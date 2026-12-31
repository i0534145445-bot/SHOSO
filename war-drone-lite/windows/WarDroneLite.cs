// WAR DRONE · LITE — native Windows x64 launcher.
// Compiles with the .NET Framework 4.x csc.exe that already ships with Windows 11:
//   %WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe /target:winexe ...
// No NuGet, no dotnet SDK, no installer, no admin rights, no network access.
//
// The original game needs Google Play Games + an Android VM (crosvm), 4 CPU
// cores, hardware virtualization and 10GB free. This launcher instead opens the
// local Canvas-2D adaptation in Edge app-mode with hardware-aware Chromium
// flags that suit the Lenovo 82YU (2 cores / ~6GB usable / Radeon 610M / 60Hz).
using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

internal static class WarDroneLite
{
    private const string GameFile = "index.html";

    [STAThread]
    private static int Main(string[] args)
    {
        bool info = args.Length > 0 &&
            (args[0] == "--info" || args[0] == "/?" || args[0] == "--help" || args[0] == "-h");

        string dir = AppDomain.CurrentDomain.BaseDirectory;
        string game = Path.Combine(dir, GameFile);
        if (!File.Exists(game))
        {
            // Also supports being run from a `windows\` subfolder inside the package.
            try
            {
                DirectoryInfo parent = Directory.GetParent(dir.TrimEnd(Path.DirectorySeparatorChar));
                if (parent != null) game = Path.Combine(parent.FullName, GameFile);
            }
            catch (Exception) { }
        }

        string browser = FindBrowser();
        if (info)
        {
            MessageBox.Show(Report(game, browser), "WAR DRONE · LITE — Windows",
                MessageBoxButtons.OK, MessageBoxIcon.Information);
            return 0;
        }

        if (!File.Exists(game))
        {
            MessageBox.Show("לא נמצא index.html לצד הקובץ WAR-DRONE-LITE.exe.\n" +
                "שמור את כל קבצי החבילה באותה תיקייה.",
                "WAR DRONE · LITE", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 2;
        }

        string url = new Uri(game).AbsoluteUri;   // file:///C:/... with spaces escaped
        if (browser != null)
        {
            // --force-device-scale-factor=1 keeps the 960x540 render target honest on
            // 1920x1080; the disabled features are pure background CPU work.
            string flags = "--app=" + url +
                " --window-size=1000,600 --window-position=100,60" +
                " --force-device-scale-factor=1" +
                " --disable-background-networking" +
                " --disable-features=Translate,MediaRouter,OptimizationHints,InterestFeedContentSuggestions" +
                " --disable-backgrounding-occluded-windows" +
                " --no-first-run --no-default-browser-check";
            Process.Start(new ProcessStartInfo(browser, flags) { WorkingDirectory = dir, UseShellExecute = true });
        }
        else
        {
            // No Chromium browser: fall back to whatever opens .html on this PC.
            Process.Start(new ProcessStartInfo(game) { UseShellExecute = true });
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
            string candidate = Path.Combine(roots[i], rels[Math.Min(i, rels.Length - 1)]);
            if (File.Exists(candidate)) return candidate;
        }
        return null;
    }

    private static string Report(string game, string browser)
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
            "WAR DRONE · LITE — התאמה ל־Windows\n" +
            "────────────────────────────────────\n" +
            "מערכת: Windows NT " + v.Major + "." + v.Minor + " · build " + v.Build + "\n" +
            "מעבד: " + Environment.ProcessorCount + " ליבות לוגיות (המקור דורש 4 פיזיות)\n" +
            "כונן פנוי: " + free + " (המקור דורש 10GB)\n" +
            "אייקון/VM: אין וירטואליזציה, אין Android VM, אין רשת\n" +
            "דפדפן: " + (browser == null ? "ברירת מחדל של המערכת" : Path.GetFileName(browser) + " (app-mode)") + "\n" +
            "רינדור: 960×540 · DPR 1 · 60Hz · Canvas 2D\n" +
            "קובץ משחק: " + (File.Exists(game) ? "נמצא" : "חסר!") + "\n\n" +
            "הרץ בלי ארגומנטים כדי לפתוח את המשחק.";
    }
}
