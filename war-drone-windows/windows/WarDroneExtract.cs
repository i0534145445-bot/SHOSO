// WAR DRONE · Materials Verifier & Extractor — native Windows x64 tool.
// Compiles with the .NET Framework 4.x csc.exe that ships with Windows 10/11:
//   %WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe /target:winexe ...
// No SDK, no NuGet, no Python, no internet, no admin rights.
//
// The second Drive file, War_Drone_500261_native_arm64.zip, is a plain ZIP of
// the same 31 AArch64 ELF libraries extracted from config.arm64_v8a.apk, plus
// MANIFEST.txt and a friendly folder layout. This tool is the Windows-native
// adaptation: it verifies every library against hashes.sha256 (generated from
// the real APK), checks MANIFEST.txt's byte totals, and safely extracts the
// archive to any folder with zip-slip protection.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Windows.Forms;

internal static class WarDroneExtract
{
    private const string HashesFile = "hashes.sha256";
    private const string ReportFile = "verification-report.txt";

    [STAThread]
    private static int Main(string[] args)
    {
        Application.EnableVisualStyles();
        string dir = AppDomain.CurrentDomain.BaseDirectory;
        string hashes = Path.Combine(dir, HashesFile);
        if (!File.Exists(hashes))
        {
            try
            {
                DirectoryInfo parent = Directory.GetParent(dir.TrimEnd(Path.DirectorySeparatorChar));
                if (parent != null)
                {
                    dir = parent.FullName;
                    hashes = Path.Combine(dir, HashesFile);
                }
            }
            catch (Exception) { }
        }

        string file = null;
        string dest = null;
        bool quiet = false;
        for (int i = 0; i < args.Length; i++)
        {
            string a = args[i];
            if (a == "--verify" || a == "--extract" || a == "/verify" || a == "/extract")
            {
                if (i + 1 < args.Length) file = args[++i];
            }
            else if (a == "--out" || a == "/out")
            {
                if (i + 1 < args.Length) dest = args[++i];
            }
            else if (a == "--quiet" || a == "/quiet") quiet = true;
            else if (a == "--info" || a == "/?" || a == "-h" || a == "--help")
            {
                MessageBox.Show(
                    "WAR DRONE · חילוץ ואימות חומרים\n\n" +
                    "WAR-DRONE-EXTRACT.exe --verify <file.zip|apk>\n" +
                    "WAR-DRONE-EXTRACT.exe --extract <file.zip> --out <dir>\n" +
                    "WAR-DRONE-EXTRACT.exe --info\n\n" +
                    "בלי ארגומנטים נפתח חלון גרפי. דוח נכתב ל־" + ReportFile,
                    "WAR DRONE", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return 0;
            }
            else if (file == null && File.Exists(a)) file = a;
        }

        if (file == null && args.Length == 0)
        {
            Application.Run(new ExtractForm(dir, hashes));
            return 0;
        }
        if (file == null || !File.Exists(file))
        {
            MessageBox.Show("לא נמצא קובץ ZIP/APK לאימות.", "WAR DRONE",
                MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 2;
        }

        Result r = Verify(file, hashes);
        string text = Report(r, hashes);
        string reportPath = dest != null && Directory.Exists(dest)
            ? Path.Combine(dest, ReportFile) : Path.Combine(dir, ReportFile);
        try { File.WriteAllText(reportPath, text, new UTF8Encoding(false)); }
        catch (Exception) { reportPath = "(לא נכתב דוח)"; }

        if (dest != null && r.Ok)
        {
            try
            {
                int n = Extract(file, dest);
                text += "\r\nחולצו " + n + " קבצים אל: " + dest + "\r\n";
                File.WriteAllText(reportPath == "(לא נכתב דוח)" ? Path.Combine(dir, ReportFile) : reportPath,
                    text, new UTF8Encoding(false));
            }
            catch (Exception ex)
            {
                text += "\r\n[שגיאת חילוץ] " + ex.Message + "\r\n";
            }
        }
        if (!quiet)
        {
            MessageBox.Show(Summary(r, dest, reportPath), "WAR DRONE · אימות חומרים",
                MessageBoxButtons.OK, r.Ok ? MessageBoxIcon.Information : MessageBoxIcon.Warning);
        }
        return r.Ok ? 0 : 1;
    }

    // -------------------------------------------------------------- verification
    private sealed class Expected
    {
        internal string Hash;
        internal long Size;
    }

    private sealed class Result
    {
        internal string File;
        internal long FileSize;
        internal string FileHash;
        internal int Total;
        internal int Matched;
        internal long Bytes;
        internal bool ManifestPresent;
        internal int ManifestEntries;
        internal long ManifestBytes;
        internal bool ManifestMatches;
        internal readonly List<string> Problems = new List<string>();
        internal readonly List<string> Unsafe = new List<string>();
        internal bool HashesLoaded;
        internal bool Ok
        {
            get { return HashesLoaded && Total == 31 && Matched == Total && Problems.Count == 0 && Unsafe.Count == 0; }
        }
    }

    private static Dictionary<string, Expected> LoadHashes(string path)
    {
        Dictionary<string, Expected> map = new Dictionary<string, Expected>(StringComparer.OrdinalIgnoreCase);
        foreach (string line in File.ReadAllLines(path))
        {
            if (line.Length == 0 || line[0] == '#') continue;
            string[] parts = line.Split(new char[] { ' ' }, StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length < 3 || parts[0].Length != 64) continue;
            long size;
            Int64.TryParse(parts[1], NumberStyles.Integer, CultureInfo.InvariantCulture, out size);
            map[parts[2]] = new Expected { Hash = parts[0].ToLowerInvariant(), Size = size };
        }
        return map;
    }

    private static Result Verify(string archivePath, string hashesPath)
    {
        Result r = new Result();
        r.File = Path.GetFileName(archivePath);
        r.FileSize = new FileInfo(archivePath).Length;
        using (SHA256Managed sha = new SHA256Managed())
        using (FileStream fs = File.OpenRead(archivePath))
            r.FileHash = BitConverter.ToString(sha.ComputeHash(fs)).Replace("-", "").ToLowerInvariant();
        if (!File.Exists(hashesPath)) return r;
        r.HashesLoaded = true;
        Dictionary<string, Expected> expected = LoadHashes(hashesPath);

        using (ZipArchive zip = ZipFile.OpenRead(archivePath))
        {
            foreach (ZipArchiveEntry e in zip.Entries)
            {
                string safe;
                try { safe = SafeMember(e.FullName); }
                catch (Exception) { r.Unsafe.Add(e.FullName); continue; }
                string name = safe.Substring(safe.LastIndexOf('/') + 1);
                if (!name.EndsWith(".so", StringComparison.OrdinalIgnoreCase)) continue;
                r.Total++;
                r.Bytes += e.Length;
                string hash;
                using (SHA256Managed sha = new SHA256Managed())
                using (Stream st = e.Open())
                    hash = BitConverter.ToString(sha.ComputeHash(st)).Replace("-", "").ToLowerInvariant();
                if (!expected.ContainsKey(name)) r.Problems.Add("לא צפוי: " + name);
                else if (expected[name].Hash != hash) r.Problems.Add("SHA-256 שונה: " + name);
                else if (expected[name].Size != e.Length) r.Problems.Add("גודל שונה: " + name);
                else r.Matched++;
            }
            foreach (string key in expected.Keys)
            {
                bool seen = false;
                foreach (ZipArchiveEntry e in zip.Entries)
                    if (SafeMemberOrEmpty(e.FullName).EndsWith(key, StringComparison.OrdinalIgnoreCase)) { seen = true; break; }
                if (!seen) r.Problems.Add("חסר: " + key);
            }
            foreach (ZipArchiveEntry e in zip.Entries)
            {
                if (!e.FullName.EndsWith("MANIFEST.txt", StringComparison.OrdinalIgnoreCase)) continue;
                r.ManifestPresent = true;
                using (StreamReader sr = new StreamReader(e.Open(), Encoding.UTF8))
                {
                    string line;
                    while ((line = sr.ReadLine()) != null)
                    {
                        string t = line.Trim();
                        int sp = t.IndexOf(' ');
                        if (sp < 1) continue;
                        long size;
                        if (Int64.TryParse(t.Substring(0, sp).Trim(), out size) &&
                            t.Substring(sp).Trim().EndsWith(".so", StringComparison.OrdinalIgnoreCase))
                        {
                            r.ManifestEntries++;
                            r.ManifestBytes += size;
                        }
                    }
                }
                break;
            }
        }
        r.ManifestMatches = r.ManifestPresent && r.ManifestEntries == r.Total && r.ManifestBytes == r.Bytes;
        return r;
    }

    // ---------------------------------------------------------------- extraction
    private static string SafeMember(string name)
    {
        string norm = name.Replace('\\', '/');
        if (norm.StartsWith("/")) throw new ArgumentException("absolute path");
        string[] raw = norm.Split('/');
        List<string> parts = new List<string>();
        foreach (string p in raw)
        {
            if (p == "..") throw new ArgumentException("path traversal");
            if (p.Length == 0 || p == ".") continue;
            if (p.IndexOf(':') >= 0) throw new ArgumentException("drive letter");
            parts.Add(p);
        }
        if (parts.Count == 0) throw new ArgumentException("empty name");
        return String.Join("/", parts.ToArray());
    }

    private static string SafeMemberOrEmpty(string name)
    {
        try { return SafeMember(name); }
        catch (Exception) { return ""; }
    }

    private static int Extract(string archivePath, string dest)
    {
        Directory.CreateDirectory(dest);
        string root = Path.GetFullPath(dest);
        int count = 0;
        using (ZipArchive zip = ZipFile.OpenRead(archivePath))
        {
            foreach (ZipArchiveEntry e in zip.Entries)
            {
                string safe = SafeMember(e.FullName);   // throws on zip-slip
                if (e.FullName.EndsWith("/")) continue;
                string target = Path.GetFullPath(Path.Combine(root, safe.Replace('/', Path.DirectorySeparatorChar)));
                if (!target.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                    throw new ArgumentException("entry escapes destination: " + e.FullName);
                Directory.CreateDirectory(Path.GetDirectoryName(target));
                using (Stream input = e.Open())
                using (FileStream output = File.Create(target))
                    input.CopyTo(output);
                count++;
            }
        }
        return count;
    }

    // ------------------------------------------------------------------- reports
    private static string Report(Result r, string hashesPath)
    {
        StringBuilder b = new StringBuilder();
        b.AppendLine("WAR DRONE 500261 — דוח אימות חומרים (Windows)");
        b.AppendLine("============================================");
        b.AppendLine("קובץ: " + r.File);
        b.AppendLine("גודל: " + r.FileSize.ToString("N0") + " בתים");
        b.AppendLine("SHA-256: " + r.FileHash);
        b.AppendLine("קובץ ייחוס: " + Path.GetFileName(hashesPath) + (r.HashesLoaded ? " (נטען)" : " (חסר!)"));
        b.AppendLine("ספריות שנמצאו: " + r.Total + " / תואמות: " + r.Matched + " / צפויות: 31");
        b.AppendLine("גודל לא־דחוס: " + r.Bytes.ToString("N0") + " בתים");
        b.AppendLine("MANIFEST.txt: " + (r.ManifestPresent
            ? r.ManifestEntries + " קבצים, " + r.ManifestBytes.ToString("N0") + " בתים, " +
              (r.ManifestMatches ? "תואם" : "לא תואם")
            : "לא נמצא (זהו ה־APK המקורי)"));
        b.AppendLine("בעיות: " + r.Problems.Count + " · נתיבים חשודים: " + r.Unsafe.Count);
        foreach (string p in r.Problems) b.AppendLine("  - " + p);
        foreach (string u in r.Unsafe) b.AppendLine("  ! " + u);
        b.AppendLine("תוצאה: " + (r.Ok ? "תקין — כל החומרים תואמים לחילוץ מה־APK" : "נמצאו אי־התאמות"));
        b.AppendLine();
        b.AppendLine("הערה: הספריות הן ELF של AArch64 (Unity IL2CPP) ואינן רצות כתוכנית Windows.");
        return b.ToString();
    }

    private static string Summary(Result r, string dest, string reportPath)
    {
        return "WAR DRONE · אימות חומרים\n\n" +
            "קובץ: " + r.File + "\n" +
            "ספריות: " + r.Matched + " / " + r.Total + " תואמות (מתוך 31 צפויות)\n" +
            "גודל לא־דחוס: " + (r.Bytes / 1048576.0).ToString("0.0") + " MB\n" +
            "MANIFEST.txt: " + (r.ManifestPresent ? (r.ManifestMatches ? "תואם" : "לא תואם") : "לא קיים") + "\n" +
            (dest != null ? "חילוץ: " + dest + "\n" : "") +
            "דוח: " + reportPath + "\n\n" +
            (r.Ok ? "✔ כל החומרים זהים לאלה שחולצו מה־APK" : "✘ נמצאו אי־התאמות — ראה דוח");
    }

    // ---------------------------------------------------------------------- GUI
    private sealed class ExtractForm : Form
    {
        private readonly string _dir;
        private readonly string _hashes;
        private string _file;
        private readonly TextBox _log;

        internal ExtractForm(string dir, string hashes)
        {
            _dir = dir;
            _hashes = hashes;
            Text = "WAR DRONE · אימות וחילוץ חומרים";
            StartPosition = FormStartPosition.CenterScreen;
            Size = new Size(620, 470);
            BackColor = Color.FromArgb(8, 17, 15);
            ForeColor = Color.FromArgb(231, 243, 236);
            Font = new Font("Segoe UI", 10f);
            RightToLeft = RightToLeft.Yes;
            RightToLeftLayout = true;

            Label title = new Label
            {
                Text = "חומרים · 500261 · arm64-v8a",
                Font = new Font("Segoe UI", 17f, FontStyle.Bold),
                ForeColor = Color.FromArgb(99, 224, 168),
                Size = new Size(560, 34), Location = new Point(20, 14),
                TextAlign = ContentAlignment.MiddleCenter
            };
            Controls.Add(title);

            _log = new TextBox
            {
                Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical,
                BackColor = Color.FromArgb(4, 10, 9), ForeColor = Color.FromArgb(180, 220, 200),
                Font = new Font("Consolas", 9.5f), Size = new Size(560, 290),
                Location = new Point(20, 56), RightToLeft = RightToLeft.No,
                Text = "בחר קובץ ZIP/APK כדי לאמת את 31 הספריות מול hashes.sha256.\r\n" +
                       "הכלי פועל אופליין, בלי אינטרנט, בלי הרשאות admin ובלי התקנה.\r\n\r\n" +
                       "קובץ ייחוס: " + _hashes + "\r\n"
            };
            Controls.Add(_log);

            AddButton("① בחר קובץ ואמת", 20, 360, delegate
            {
                using (OpenFileDialog d = new OpenFileDialog())
                {
                    d.Filter = "ZIP / APK|*.zip;*.apk|כל הקבצים|*.*";
                    d.Title = "בחר את War_Drone_500261_native_arm64.zip";
                    if (d.ShowDialog() != DialogResult.OK) return;
                    _file = d.FileName;
                    try
                    {
                        Result r = Verify(_file, _hashes);
                        Log(Report(r, _hashes));
                        MessageBox.Show(Summary(r, null, Path.Combine(_dir, ReportFile)),
                            "WAR DRONE · אימות", MessageBoxButtons.OK,
                            r.Ok ? MessageBoxIcon.Information : MessageBoxIcon.Warning);
                        try { File.WriteAllText(Path.Combine(_dir, ReportFile), Report(r, _hashes), new UTF8Encoding(false)); }
                        catch (Exception) { }
                    }
                    catch (Exception ex) { Log("שגיאה: " + ex.Message); }
                }
            });
            AddButton("② חלץ לתיקייה", 210, 360, delegate
            {
                if (_file == null)
                {
                    MessageBox.Show("קודם בחר ואמת קובץ.", "WAR DRONE", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    return;
                }
                using (FolderBrowserDialog d = new FolderBrowserDialog())
                {
                    d.Description = "תיקיית יעד לחילוץ החומרים";
                    if (d.ShowDialog() != DialogResult.OK) return;
                    try
                    {
                        int n = Extract(_file, d.SelectedPath);
                        Log("חולצו " + n + " קבצים אל: " + d.SelectedPath);
                        MessageBox.Show("החילוץ הסתיים: " + n + " קבצים.\n" + d.SelectedPath,
                            "WAR DRONE", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    }
                    catch (Exception ex) { Log("שגיאת חילוץ: " + ex.Message); }
                }
            });
            AddButton("③ דוח חומרים", 400, 360, delegate
            {
                string page = Path.Combine(_dir, "materials.html");
                if (File.Exists(page)) System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(page) { UseShellExecute = true });
                else MessageBox.Show("materials.html לא נמצא לצד ה־EXE.", "WAR DRONE");
            });
        }

        private void AddButton(string text, int x, int y, EventHandler click)
        {
            Button b = new Button
            {
                Text = text, FlatStyle = FlatStyle.Flat,
                BackColor = Color.FromArgb(16, 29, 26), ForeColor = Color.FromArgb(231, 243, 236),
                Size = new Size(180, 38), Location = new Point(x, y)
            };
            b.FlatAppearance.BorderColor = Color.FromArgb(37, 69, 61);
            b.Click += click;
            Controls.Add(b);
        }

        private void Log(string text)
        {
            _log.Text = text;
            _log.SelectionStart = 0;
            _log.ScrollToCaret();
        }
    }
}
