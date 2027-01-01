// WAR DRONE · Windows Edition — native x64 launcher (PE / .NET Framework 4.x).
// Compiles with the csc.exe that already ships with Windows 10/11:
//   %WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe /target:winexe ...
// No SDK, no NuGet, no installer, no admin rights, no network access.
//
// Why a launcher at all? The shared Drive file is
// War_Drone_500261_arm64_split.apk — an Android config split containing 31
// AArch64 ELF libraries (Unity IL2CPP), with no DEX, assets or metadata. ARM64
// ELF code cannot run as a Windows x64 PE, so this is the Windows-native
// deliverable: a real .exe that opens the offline adaptation and the report of
// the materials actually extracted from that APK. See ../MATERIALS.md.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text.RegularExpressions;
using System.Windows.Forms;

internal static class WarDroneWindows
{
    private const string GameFile = "index.html";
    private const string MaterialsFile = "materials.html";
    private const string ManifestFile = "materials.json";

    private static readonly Color Bg = Color.FromArgb(8, 17, 15);
    private static readonly Color Panel = Color.FromArgb(16, 29, 26);
    private static readonly Color Teal = Color.FromArgb(99, 224, 168);
    private static readonly Color Dim = Color.FromArgb(143, 174, 159);

    [STAThread]
    private static int Main(string[] args)
    {
        Application.EnableVisualStyles();
        string dir = AppDomain.CurrentDomain.BaseDirectory;
        string game = Path.Combine(dir, GameFile);
        string materials = Path.Combine(dir, MaterialsFile);
        string manifest = Path.Combine(dir, ManifestFile);

        // Fall back to the parent folder (the .exe may sit in windows\).
        if (!File.Exists(game))
        {
            try
            {
                DirectoryInfo parent = Directory.GetParent(dir.TrimEnd(Path.DirectorySeparatorChar));
                if (parent != null)
                {
                    dir = parent.FullName;
                    game = Path.Combine(dir, GameFile);
                    materials = Path.Combine(dir, MaterialsFile);
                    manifest = Path.Combine(dir, ManifestFile);
                }
            }
            catch (Exception) { }
        }

        string arg = args.Length > 0 ? args[0].ToLowerInvariant() : "";
        if (arg == "--game" || arg == "/game") return Open(game, true);
        if (arg == "--materials" || arg == "/materials") return Open(materials, false);
        if (arg == "--info" || arg == "/?" || arg == "-h" || arg == "--help")
        {
            MessageBox.Show(Report(game, materials), "WAR DRONE · Windows Edition",
                MessageBoxButtons.OK, MessageBoxIcon.Information);
            return 0;
        }

        Application.Run(new LauncherForm(game, materials, manifest));
        return 0;
    }

    /// <summary>Open a local HTML file in a clean app-mode window (or default browser).</summary>
    private static int Open(string file, bool gameMode)
    {
        if (!File.Exists(file))
        {
            MessageBox.Show("חסר קובץ: " + Path.GetFileName(file) + "\nשמור את כל קבצי החבילה באותה תיקייה.",
                "WAR DRONE", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 2;
        }
        string browser = FindBrowser();
        string url = new Uri(file).AbsoluteUri;   // file:///C:/... with spaces escaped
        if (browser != null)
        {
            string flags = "--app=" + url +
                (gameMode ? " --window-size=1280,760 --force-device-scale-factor=1" : " --window-size=1100,800") +
                " --window-position=80,50 --disable-background-networking" +
                " --disable-features=Translate,MediaRouter,OptimizationHints" +
                " --disable-backgrounding-occluded-windows" +
                " --no-first-run --no-default-browser-check";
            Process.Start(new ProcessStartInfo(browser, flags)
            {
                WorkingDirectory = Path.GetDirectoryName(file),
                UseShellExecute = true
            });
        }
        else
        {
            Process.Start(new ProcessStartInfo(file) { UseShellExecute = true });
        }
        return 0;
    }

    private static string FindBrowser()
    {
        string[] roots = {
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData)
        };
        string[] rels = {
            @"Microsoft\Edge\Application\msedge.exe",
            @"Google\Chrome\Application\chrome.exe",
            @"Microsoft\Edge\Application\msedge.exe"
        };
        for (int i = 0; i < roots.Length; i++)
        {
            if (String.IsNullOrEmpty(roots[i])) continue;
            string candidate = Path.Combine(roots[i], rels[i]);
            if (File.Exists(candidate)) return candidate;
        }
        return null;
    }

    /// <summary>Small hardware/system report — no admin rights needed.</summary>
    private static string Report(string game, string materials)
    {
        string free = "?";
        try
        {
            DriveInfo drive = new DriveInfo(Path.GetPathRoot(game));
            free = (drive.AvailableFreeSpace / 1073741824.0).ToString("0.0") + " GB";
        }
        catch (Exception) { }
        Version v = Environment.OSVersion.Version;
        return
            "WAR DRONE · Windows Edition — דוח מערכת\n" +
            "────────────────────────────────────\n" +
            "מערכת: Windows NT " + v.Major + "." + v.Minor + " · build " + v.Build + "\n" +
            "מעבד: " + Environment.ProcessorCount + " ליבות לוגיות\n" +
            "כונן פנוי: " + free + "\n" +
            "דפדפן: " + (FindBrowser() == null ? "ברירת המחדל" : Path.GetFileName(FindBrowser()) + " (app-mode)") + "\n" +
            "משחק: " + (File.Exists(game) ? "נמצא" : "חסר!") + "\n" +
            "דוח חומרים: " + (File.Exists(materials) ? "נמצא" : "חסר!") + "\n" +
            "כלי אימות/חילוץ: " + (File.Exists(Path.Combine(Path.GetDirectoryName(game), "WAR-DRONE-EXTRACT.exe")) ? "נמצא" : "חסר!") + "\n" +
            "וירטואליזציה / Android VM / רשת: לא נדרשים\n\n" +
            "מקור: War_Drone_500261_arm64_split.apk · com.miniclip.drone1 · 500261";
    }

    private sealed class LauncherForm : Form
    {
        private readonly string _game;
        private readonly string _materials;

        internal LauncherForm(string game, string materials, string manifest)
        {
            _game = game;
            _materials = materials;
            Text = "WAR DRONE · Windows Edition";
            StartPosition = FormStartPosition.CenterScreen;
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            MinimizeBox = false;
            Size = new Size(460, 405);
            BackColor = Bg;
            ForeColor = Color.FromArgb(231, 243, 236);
            RightToLeft = RightToLeft.Yes;
            RightToLeftLayout = true;
            Font = new Font("Segoe UI", 10f);

            Label title = new Label
            {
                Text = "WAR DRONE",
                Font = new Font("Segoe UI", 24f, FontStyle.Bold),
                ForeColor = Teal,
                AutoSize = false,
                Size = new Size(420, 44),
                Location = new Point(20, 18),
                TextAlign = ContentAlignment.MiddleCenter
            };
            Label sub = new Label
            {
                Text = "מהדורת Windows · נבנה מהחומרים שחולצו מה־APK",
                ForeColor = Dim,
                AutoSize = false,
                Size = new Size(420, 24),
                Location = new Point(20, 64),
                TextAlign = ContentAlignment.MiddleCenter
            };
            Label facts = new Label
            {
                Text = Facts(manifest),
                ForeColor = Dim,
                AutoSize = false,
                Size = new Size(420, 42),
                Location = new Point(20, 92),
                TextAlign = ContentAlignment.MiddleCenter,
                Font = new Font("Segoe UI", 8.5f)
            };
            Controls.Add(title);
            Controls.Add(sub);
            Controls.Add(facts);

            AddButton("▶   שחק — משחק אופליין", 140, delegate { Open(_game, true); });
            AddButton("▤   חומרים מה־APK (דוח מלא)", 184, delegate { Open(_materials, false); });
            AddButton("✓   אמת / חלץ את קובץ ה־ZIP", 228, delegate { OpenExtractor(); });
            AddButton("ⓘ   דוח מערכת", 272, delegate
            {
                MessageBox.Show(Report(_game, _materials), "WAR DRONE · Windows Edition",
                    MessageBoxButtons.OK, MessageBoxIcon.Information);
            });

            Button quit = new Button
            {
                Text = "יציאה",
                FlatStyle = FlatStyle.Flat,
                BackColor = Bg,
                ForeColor = Dim,
                Size = new Size(90, 28),
                Location = new Point(20, 330)
            };
            quit.FlatAppearance.BorderColor = Panel;
            quit.Click += delegate { Close(); };
            Controls.Add(quit);
        }

        private void AddButton(string text, int top, EventHandler click)
        {
            Button b = new Button
            {
                Text = text,
                FlatStyle = FlatStyle.Flat,
                BackColor = Panel,
                ForeColor = Color.FromArgb(231, 243, 236),
                Size = new Size(400, 40),
                Location = new Point(20, top),
                Font = new Font("Segoe UI", 11f)
            };
            b.FlatAppearance.BorderColor = Color.FromArgb(37, 69, 61);
            b.FlatAppearance.MouseOverBackColor = Color.FromArgb(22, 45, 38);
            b.Click += click;
            Controls.Add(b);
        }

        /// <summary>Launch the native verifier/extractor built from WarDroneExtract.cs.</summary>
        private static void OpenExtractor()
        {
            string dir = AppDomain.CurrentDomain.BaseDirectory;
            string exe = Path.Combine(dir, "WAR-DRONE-EXTRACT.exe");
            if (File.Exists(exe))
            {
                Process.Start(new ProcessStartInfo(exe) { WorkingDirectory = dir, UseShellExecute = true });
            }
            else
            {
                MessageBox.Show("WAR-DRONE-EXTRACT.exe לא נמצא לצד הלאנצ'ר.\n" +
                    "הורד את החבילה המלאה מה־Actions או הרץ windows\\build-exe.bat.",
                    "WAR DRONE", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        }

        /// <summary>Reads a few real numbers from the generated materials.json.</summary>
        private static string Facts(string manifest)
        {
            try
            {
                string json = File.ReadAllText(manifest);
                string pkg = Match(json, "\"package\"\\s*:\\s*\"([^\"]+)\"");
                string ver = Match(json, "\"versionCode\"\\s*:\\s*(\\d+)");
                string libs = Match(json, "\"nativeLibraries\"\\s*:\\s*(\\d+)");
                string bytes = Match(json, "\"uncompressedBytes\"\\s*:\\s*(\\d+)");
                double mb = 0;
                Double.TryParse(bytes, out mb);
                return pkg + " · " + ver + " · " + libs + " ספריות AArch64 · " +
                       (mb / 1048576.0).ToString("0.0") + " MB שחולצו";
            }
            catch (Exception)
            {
                return "com.miniclip.drone1 · 500261 · config.arm64_v8a";
            }
        }

        private static string Match(string text, string pattern)
        {
            System.Text.RegularExpressions.Match m = Regex.Match(text, pattern);
            return m.Success ? m.Groups[1].Value : "?";
        }
    }
}
