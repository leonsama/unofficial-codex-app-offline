using System;
using System.IO;
using System.Diagnostics;
using System.Windows.Forms;

internal static class CodexLauncher {
    static string ConfiguredHome(string root) {
        if (!String.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("CODEX_HOME"))) return null;
        foreach (var file in new[]{"skill-installer.env", @"_internal\skill-installer.env"}) {
            string path = Path.Combine(root,file);
            if (!File.Exists(path)) continue;
            foreach (string line in File.ReadLines(path)) {
                int sep = line.IndexOf('=');
                if (sep < 0 || !String.Equals(line.Substring(0,sep).Trim(),"CODEX_HOME",StringComparison.OrdinalIgnoreCase)) continue;
                string value = line.Substring(sep+1).Trim().Trim('"');
                if (value.Length > 0) return Path.GetFullPath(Path.Combine(root,value));
            }
        }
        return null;
    }

    [STAThread]
    static int Main(string[] args) {
        try {
            string root = AppDomain.CurrentDomain.BaseDirectory;
            string app = Path.Combine(root,@"_internal\app");
            var start = new ProcessStartInfo(Path.Combine(app,"ChatGPT.exe")) {
                WorkingDirectory=app, UseShellExecute=false, CreateNoWindow=true
            };
            if (args.Length != 0) {
                Uri link;
                if (args.Length != 1 || !args[0].StartsWith("codex://",StringComparison.OrdinalIgnoreCase)
                    || !Uri.TryCreate(args[0],UriKind.Absolute,out link)) return 2;
                start.Arguments = "\"" + link.AbsoluteUri + "\"";
            }
            start.EnvironmentVariables["CODEX_ELECTRON_ENABLE_WINDOWS_COMPUTER_USE"]="1";
            start.EnvironmentVariables["CODEX_OFFLINE_ROOT"]=root;
            if (String.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("CODEX_ELECTRON_USER_DATA_PATH"))) {
                start.EnvironmentVariables["CODEX_ELECTRON_USER_DATA_PATH"] =
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "ChatGPT Offline");
            }
            string home = ConfiguredHome(root);
            if (home != null) start.EnvironmentVariables["CODEX_HOME"]=home;
            using (Process.Start(start)) { }
            return 0;
        } catch (Exception error) {
            MessageBox.Show(error.Message,"无法启动 ChatGPT",MessageBoxButtons.OK,MessageBoxIcon.Error);
            return 1;
        }
    }
}
