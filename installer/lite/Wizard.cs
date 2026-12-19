using System;
using System.IO;
using System.Linq;
using System.Drawing;
using System.Threading;
using System.Threading.Tasks;
using System.Diagnostics;
using System.Windows.Forms;
using Microsoft.Win32;

internal sealed class Wizard : Form {
    readonly Profile profile;
    readonly string home=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),".codex");
    static readonly string[] Keys={"skills","chromehost","codexlinks","appshim","computeruse","chromeguide"};
    static readonly string[] Titles={"安装默认离线技能","注册 @chrome 本机桥接","注册用于 CLI /app 的 codex:// 链接","安装 PowerShell shim（可能与商店版冲突）","修复 Computer Use 插件布局","打开 Chrome 扩展设置引导"};
    readonly CheckBox[] tasks=Titles.Select((t,i)=>new CheckBox{Text=t,Width=520,Height=29,Checked=i==0||i==2||i==4}).ToArray();
    readonly RadioButton existing=new RadioButton{Text="使用已安装的 Codex，仅更新配置",Width=510,Height=38,Checked=true};
    readonly RadioButton reinstall=new RadioButton{Width=510,Height=38};
    readonly CheckBox confirm=new CheckBox{Width=510,Height=38};
    readonly Label header=new Label{AutoSize=false,Height=54,Width=535,Font=new Font("Microsoft YaHei UI",15),ForeColor=Color.FromArgb(12,77,139)};
    readonly FlowLayoutPanel content=new FlowLayoutPanel{Left=30,Top=28,Width=545,Height=333,FlowDirection=FlowDirection.TopDown,WrapContents=false};
    readonly Button back=new Button{Left=267,Top=384,Width=95,Height=32,Text="上一步"};
    readonly Button next=new Button{Left=369,Top=384,Width=95,Height=32,Text="下一步"};
    readonly Button cancel=new Button{Left=471,Top=384,Width=95,Height=32,Text="取消"};
    readonly CancellationTokenSource stop=new CancellationTokenSource();
    string offlineDir;
    bool installed,busy,installing,finished,choice;
    static Label Note(string text) { return new Label{Width=515,Height=58,Text=text,AutoEllipsis=true}; }
    void Page(string title,params Control[] controls) {
        content.SuspendLayout();
        content.Controls.Clear();
        header.Text=title;
        content.Controls.Add(header);
        content.Controls.AddRange(controls);
        content.ResumeLayout();
    }
    public Wizard(Profile p) {
        profile=p;
        Text="Codex 安装助手";
        Font=new Font("Microsoft YaHei UI",10);
        AutoScaleMode=AutoScaleMode.Dpi;
        ClientSize=new Size(596,436);
        AutoScaleDimensions=new SizeF(96,96);
        BackColor=Color.White;
        FormBorderStyle=FormBorderStyle.FixedDialog;
        MaximizeBox=false;
        StartPosition=FormStartPosition.CenterScreen;
        Controls.AddRange(new Control[]{content,back,next,cancel});
        AcceptButton=next;
        next.Enabled=back.Enabled=false;
        Page("正在检测 Codex…");
        Shown+=async delegate {
            try {
                offlineDir=FindOffline();
                installed=offlineDir!=null || await Task.Run((Func<bool>)Official);
                if(IsDisposed) return;
                if(installed) Choose(); else Tasks();
            } catch { Page("无法检测安装状态",Note("请确认当前用户可以查询 Windows 应用包。")); }
        };
        back.Click+=delegate { Choose(); };
        confirm.CheckedChanged+=delegate { next.Enabled=confirm.Checked; };
        cancel.Click+=delegate { Close(); };
        FormClosing+=(s,e)=>{ if(busy) { e.Cancel=true; if(!installing) stop.Cancel(); } };
        next.Click+=async delegate {
            if(finished) {Close();return;}
            if(choice) { if(existing.Checked) Confirm(); else Tasks(); return; }
            await Apply(installed && existing.Checked);
        };
    }
    static string FindOffline() {
        const string key=@"Software\Microsoft\Windows\CurrentVersion\Uninstall\{A68E32B0-4AA6-4B16-9364-B668731F7062}_is1";
        using(var k=Registry.CurrentUser.OpenSubKey(key)) {
            string dir=k==null ? null : k.GetValue("InstallLocation") as string;
            if(!String.IsNullOrEmpty(dir) && File.Exists(Path.Combine(dir,@"_internal\app\ChatGPT.exe")) &&
                File.Exists(Path.Combine(dir,@"_internal\app\resources\app.asar"))) return dir.TrimEnd('\\');
        }
        return null;
    }
    static bool Official() {
        string powershell=Path.Combine(Environment.SystemDirectory,@"WindowsPowerShell\v1.0\powershell.exe");
        using(var p=Process.Start(new ProcessStartInfo(powershell,
            "-NoProfile -NonInteractive -Command \"try {if (Appx\\Get-AppxPackage -Name OpenAI.Codex -ErrorAction Stop | Where-Object PackageFamilyName -eq 'OpenAI.Codex_2p2nqsd0c76g0') {exit 0}; exit 1} catch {exit 2}\"")
            {UseShellExecute=false,CreateNoWindow=true})) {
            if(!p.WaitForExit(20000) || p.ExitCode>1 || p.ExitCode<0) throw new IOException();
            return p.ExitCode==0;
        }
    }
    void Choose() {
        choice=true;
        reinstall.Text=offlineDir==null ? "安装 Codex 离线版" : "在原目录重新安装 Codex 离线版";
        bool previous=existing.Checked;
        Page("选择安装方式",Note(offlineDir==null?"已检测到官方 Codex 桌面版。":"已检测到 Codex 离线版，将优先配置离线版。"),existing,reinstall);
        existing.Checked=previous;
        reinstall.Checked=!previous;
        back.Enabled=false; next.Enabled=true; next.Text="下一步";
    }
    void Tasks() {
        choice=false;
        Page("选择附加任务",tasks);
        content.Controls.Add(Note("安装位置  "+InstallDir));
        back.Enabled=installed; next.Enabled=true; next.Text="下载安装";
    }
    string InstallDir {get{return offlineDir??Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),"Codex");}}
    void Confirm() {
        choice=false;
        confirm.Checked=false;
        confirm.Text=offlineDir==null?"确认合并配置，覆盖同名项并保留其他设置":"确认覆盖离线版专用配置文件";
        Page("更新 Codex 配置",Note(Profile.Target(home,offlineDir!=null)),confirm,Note("取消后将退出，现有配置保持不变。"));
        back.Enabled=true; next.Enabled=false; next.Text="应用配置";
    }
    async Task Apply(bool onlyConfig) {
        busy=true; next.Enabled=back.Enabled=false;
        string tmp=null;
        try {
            if(!onlyConfig) {
                tmp=Path.Combine(Path.GetTempPath(),"Codex-"+Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(tmp);
                string file=Path.Combine(tmp,"setup.exe");
                var d=new Download();
                var bar=new ProgressBar{Width=510,Height=14,Style=ProgressBarStyle.Marquee};
                var status=Note("正在连接下载服务器…");
                Page("正在下载 Codex",status,bar);
                using(var timer=new System.Windows.Forms.Timer{Interval=300}) {
                    var sw=Stopwatch.StartNew();
                    timer.Tick+=delegate {
                        long total=d.Total, bytes=d.Bytes;
                        double speed=bytes/sw.Elapsed.TotalSeconds;
                        if(total>0) {bar.Style=ProgressBarStyle.Continuous;bar.Value=(int)Math.Min(100,bytes*100/total);}
                        status.Text=String.Format("{0:F1} MB   ·   {1:F1} MB/s",bytes/1048576d,speed/1048576d);
                        if(total>0 && speed>0) status.Text+=String.Format("   ·   {0}%   ·   剩余约 {1:F0} 秒",bar.Value,Math.Max(0,total-bytes)/speed);
                    };
                    timer.Start();
                    await Task.Run(()=>d.Run(profile.Url,file,stop.Token));
                }
                stop.Token.ThrowIfCancellationRequested();
                installing=true; cancel.Enabled=false;
                bar.Style=ProgressBarStyle.Marquee;
                Page("正在安装 Codex",Note("正在复制应用文件并执行所选任务，请稍候。"),bar);
                string selected=String.Join(",",Keys.Where((k,i)=>tasks[i].Checked));
                var info=new ProcessStartInfo(file,"/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /LANG=zh /DIR=\""+InstallDir+"\" /TASKS=\""+selected+"\""){
                    UseShellExecute=false,WorkingDirectory=tmp
                };
                using(var proc=Process.Start(info)) {
                    await Task.Run((Action)proc.WaitForExit);
                    if(proc.ExitCode!=0) throw new IOException("安装失败，退出码 "+proc.ExitCode);
                }
            }
            profile.Write(home,!onlyConfig || offlineDir!=null);
            Page(onlyConfig?"配置已更新":"安装完成",Note(Profile.Target(home,!onlyConfig || offlineDir!=null)),Note("重新启动 Codex 后新配置生效。"));
        } catch(Exception e) {
            Page(stop.IsCancellationRequested?"下载已取消":"未能完成操作", Note(stop.IsCancellationRequested?"未安装程序。":"请检查下载地址、网络和配置文件权限后重试。"),Note(e.GetType().Name));
        } finally {
            if(tmp!=null) {try { File.Delete(Path.Combine(tmp,"setup.exe")); Directory.Delete(tmp); } catch(IOException) {} catch(UnauthorizedAccessException) {}}
            busy=false;finished=true;cancel.Visible=false;back.Visible=false;next.Enabled=true;next.Text="关闭";
        }
    }
}
