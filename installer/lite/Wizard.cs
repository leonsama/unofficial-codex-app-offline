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
    string ConfigHome(bool offline) {
        var configured = Environment.GetEnvironmentVariable("CODEX_HOME");
        if(!String.IsNullOrWhiteSpace(configured)) return configured.Trim();
        if(offline) {
            string root=InstallDir;
            foreach(var file in new[]{"skill-installer.env",@"_internal\skill-installer.env"}) {
                string path=Path.Combine(root,file);
                if(!File.Exists(path)) continue;
                foreach(string line in File.ReadLines(path)) {
                    int sep=line.IndexOf('=');
                    if(sep<0 || !String.Equals(line.Substring(0,sep).Trim(),"CODEX_HOME",StringComparison.OrdinalIgnoreCase)) continue;
                    string value=line.Substring(sep+1).Trim().Trim('"');
                    if(value.Length>0) return Path.GetFullPath(Path.Combine(root,value));
                }
            }
        }
        return home;
    }
    static readonly string[] Keys={"skills","chromehost","codexlinks","appshim","computeruse","chromeguide"};
    static readonly string[] Titles={"安装默认离线技能","注册 @chrome 本机桥接","注册用于 CLI /app 的 codex:// 链接","安装 PowerShell shim（可能与商店版冲突）","修复 Computer Use 插件布局","打开 Chrome 扩展设置引导"};
    readonly CheckBox[] tasks=Titles.Select((t,i)=>new CheckBox{Text=t,Checked=i==0||i==2||i==4}).ToArray();
    readonly RadioButton existing=new RadioButton{Text="使用已安装的 ChatGPT，仅更新配置",Checked=true};
    readonly RadioButton reinstall=new RadioButton();
    readonly CheckBox confirm=new CheckBox();
    readonly Label header=new Label{Font=new Font("Microsoft YaHei UI",13,FontStyle.Bold),ForeColor=Color.FromArgb(12,77,139)};
    readonly FlowLayoutPanel content=new FlowLayoutPanel{FlowDirection=FlowDirection.TopDown,WrapContents=false};
    readonly WizardButton back=new WizardButton{Text="上一步"};
    readonly WizardButton next=new WizardButton{Text="下一步",Primary=true};
    readonly WizardButton cancel=new WizardButton{Text="取消"};
    readonly TextBox folder=new TextBox{Text=Environment.GetFolderPath(Environment.SpecialFolder.UserProfile)};
    readonly Label installPreview=new Label{AutoEllipsis=true};
    enum Step { Choose, Location, Tasks, Confirm }
    Step step;
    readonly float scale;
    int Px(int value) { return (int)Math.Round(value*scale); }
    readonly CancellationTokenSource stop=new CancellationTokenSource();
    string offlineDir,firstInstallDir;
    bool installed,busy,installing,finished;
    Label Note(string text) { return new Label{Width=Px(414),Height=Px(44),Text=text,AutoEllipsis=true}; }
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
        Text="ChatGPT 安装助手";
        AutoScaleMode=AutoScaleMode.None;
        using(var g=Graphics.FromHwnd(IntPtr.Zero)) scale=g.DpiX/96f;
        Font=new Font("Microsoft YaHei UI",9);
        ClientSize=new Size(Px(464),Px(332));
        content.SetBounds(Px(20),Px(18),Px(426),Px(254));
        header.Size=new Size(Px(414),Px(38));
        foreach(var task in tasks) {
            task.Size=new Size(Px(414),Px(26));
            task.Margin=new Padding(3,0,3,0);
        }
        existing.Size=reinstall.Size=confirm.Size=new Size(Px(414),Px(32));
        back.SetBounds(Px(174),Px(282),Px(84),Px(32));
        next.SetBounds(Px(266),Px(282),Px(84),Px(32));
        cancel.SetBounds(Px(358),Px(282),Px(84),Px(32));
        BackColor=Color.White;
        FormBorderStyle=FormBorderStyle.FixedDialog;
        MaximizeBox=false;
        StartPosition=FormStartPosition.CenterScreen;
        Controls.AddRange(new Control[]{content,back,next,cancel});
        AcceptButton=next;
        next.Enabled=back.Enabled=false;
        Page("正在检测 ChatGPT…");
        installPreview.Size=new Size(Px(414),Px(44));
        folder.TextChanged+=delegate { PreviewLocation(); };
        Shown+=async delegate {
            try {
                offlineDir=FindOffline();
                installed=offlineDir!=null || await Task.Run((Func<bool>)Official);
                if(IsDisposed) return;
                if(installed) Choose(); else LocationPage();
            } catch { Page("无法检测安装状态",Note("请确认当前用户可以查询 Windows 应用包。")); }
        };
        back.Click+=delegate { if(step==Step.Tasks && offlineDir==null) LocationPage(); else Choose(); };
        confirm.CheckedChanged+=delegate { next.Enabled=confirm.Checked; };
        cancel.Click+=delegate { Close(); };
        FormClosing+=(s,e)=>{ if(busy) { e.Cancel=true; if(!installing) stop.Cancel(); } };
        next.Click+=async delegate {
            if(finished) {Close();return;}
            if(step==Step.Choose) {
                if(existing.Checked) Confirm(); else if(offlineDir==null) LocationPage(); else Tasks();
                return;
            }
            if(step==Step.Location) { AcceptLocation(); return; }
            await Apply(step==Step.Confirm);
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
        step=Step.Choose;
        reinstall.Text=offlineDir==null ? "安装 ChatGPT 离线版" : "在原目录重新安装 ChatGPT 离线版";
        bool previous=existing.Checked;
        Page("选择安装方式",Note(offlineDir==null?"已检测到官方 ChatGPT 桌面版。":"已检测到 ChatGPT 离线版，将优先配置离线版。"),existing,reinstall);
        existing.Checked=previous;
        reinstall.Checked=!previous;
        back.Enabled=false; next.Enabled=true; next.Text="下一步";
    }
    void LocationPage() {
        step=Step.Location;
        var row=new Panel{Width=Px(414),Height=Px(38)};
        var browse=new WizardButton{Text="浏览…"};
        browse.SetBounds(Px(336),0,Px(78),Px(30));
        folder.SetBounds(0,(Px(30)-folder.PreferredHeight)/2,Px(326),folder.PreferredHeight);
        browse.Click+=delegate {
            using(var picker=new FolderBrowserDialog{Description="选择 ChatGPT 的安装父目录",SelectedPath=folder.Text}) {
                if(picker.ShowDialog(this)==DialogResult.OK) folder.Text=picker.SelectedPath;
            }
        };
        row.Controls.AddRange(new Control[]{folder,browse});
        Page("选择安装目录",Note("请选择当前用户可写的父目录。安装程序会在其中创建 ChatGPT 文件夹。"),row,installPreview);
        PreviewLocation();
        back.Enabled=installed; next.Enabled=true; next.Text="下一步";
    }
    static string ResolveInstallDir(string input) {
        string value=input.Trim();
        if(value.Length<3 || !Char.IsLetter(value[0]) || value[1]!=':' || (value[2]!='\\' && value[2]!='/') ||
            value.Substring(2).IndexOfAny(new[]{'*','?',':','"'})>=0)
            throw new ArgumentException();
        string parent=Path.GetFullPath(value);
        if(File.Exists(parent)) throw new ArgumentException();
        parent=parent.TrimEnd('\\');
        string dir=String.Equals(Path.GetFileName(parent),"ChatGPT",StringComparison.OrdinalIgnoreCase)
            ? parent : Path.Combine(parent+"\\","ChatGPT");
        if(File.Exists(dir)) throw new ArgumentException();
        return dir;
    }
    void PreviewLocation() {
        try { installPreview.Text="安装位置  "+ResolveInstallDir(folder.Text); }
        catch(Exception ex) {
            if(!(ex is ArgumentException || ex is IOException || ex is NotSupportedException)) throw;
            installPreview.Text="请输入有效的本地文件夹路径。";
        }
    }
    void AcceptLocation() {
        try {
            firstInstallDir=ResolveInstallDir(folder.Text);
        } catch(Exception ex) {
            if(!(ex is ArgumentException || ex is IOException || ex is NotSupportedException)) throw;
            MessageBox.Show(this,"请输入有效的本地文件夹路径，例如 D:\\Apps。","安装目录",MessageBoxButtons.OK,MessageBoxIcon.Warning);
            folder.Focus();
            return;
        }
        Tasks();
    }
    void Tasks() {
        step=Step.Tasks;
        Page("选择附加任务",tasks);
        content.Controls.Add(Note("安装位置  "+InstallDir));
        back.Enabled=true; next.Enabled=true; next.Text="下载安装";
    }
    string InstallDir {get{return offlineDir??firstInstallDir;}}
    void Confirm() {
        step=Step.Confirm;
        confirm.Checked=false;
        confirm.Text="确认合并配置，覆盖同名项并保留其他设置";
        bool offline=offlineDir!=null;
        Page("更新 ChatGPT 配置",Note(Profile.Target(ConfigHome(offline),offline)),confirm,Note("取消后将退出，现有配置保持不变。"));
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
                var bar=new ProgressBar{Width=Px(414),Height=Px(12),Style=ProgressBarStyle.Marquee};
                var status=Note("正在连接下载服务器…");
                Page("正在下载 ChatGPT",status,bar);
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
                Page("正在安装 ChatGPT",Note("正在复制应用文件并执行所选任务，请稍候。"),bar);
                string selected=String.Join(",",Keys.Where((k,i)=>tasks[i].Checked));
                var info=new ProcessStartInfo(file,"/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /LANG=zh /DIR=\""+InstallDir+"\" /TASKS=\""+selected+"\""){
                    UseShellExecute=false,WorkingDirectory=tmp
                };
                using(var proc=Process.Start(info)) {
                    await Task.Run((Action)proc.WaitForExit);
                    if(proc.ExitCode!=0) throw new IOException("安装失败，退出码 "+proc.ExitCode);
                }
            }
            bool offline = !onlyConfig || offlineDir!=null;
            string configHome = ConfigHome(offline);
            profile.Write(configHome,offline);
            Page(onlyConfig?"配置已更新":"安装完成",Note(Profile.Target(configHome,offline)),Note("重新启动 ChatGPT 后新配置生效。"));
        } catch(Exception e) {
            Page(stop.IsCancellationRequested?"下载已取消":"未能完成操作", Note(stop.IsCancellationRequested?"未安装程序。":"请检查下载地址、网络和配置文件权限后重试。"),Note(e.GetType().Name));
        } finally {
            if(tmp!=null) {try { File.Delete(Path.Combine(tmp,"setup.exe")); Directory.Delete(tmp); } catch(IOException) {} catch(UnauthorizedAccessException) {}}
            next.Left=cancel.Left;busy=false;finished=true;cancel.Visible=false;back.Visible=false;next.Enabled=true;next.Text="关闭";
        }
    }
}
