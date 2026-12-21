using System;
using System.IO;
using System.Reflection;
using System.Windows.Forms;
using System.Runtime.CompilerServices;

internal static class Program {
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern bool SetProcessDPIAware();
    [STAThread]
    static int Main(string[] args) {
        AppDomain.CurrentDomain.AssemblyResolve += (sender,e) => {
            if (new AssemblyName(e.Name).Name!="Tomlyn") return null;
            using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("Tomlyn.dll"))
            using (var m = new MemoryStream()) {
                s.CopyTo(m);
                return Assembly.Load(m.ToArray());
            }
        };
        try { return Run(args); }
        catch (Exception e) {
            if (args.Length==0) MessageBox.Show(e is InvalidDataException ? e.Message : "无法读取安装配置，请检查追加块。","ChatGPT 安装助手",MessageBoxButtons.OK,MessageBoxIcon.Error);
            else Console.Error.WriteLine(e.GetType().Name);
            return 1;
        }
    }
    [MethodImpl(MethodImplOptions.NoInlining)]
    static int Run(string[] args) {
        var p = Profile.Read(Assembly.GetExecutingAssembly().Location);
        if (args.Length==1 && args[0]=="--check-profile") return 0;
        SetProcessDPIAware();
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new Wizard(p));
        return 0;
    }
}
