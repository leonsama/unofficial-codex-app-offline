#define MyAppId "{A68E32B0-4AA6-4B16-9364-B668731F7062}"
#define MyAppVersion "__APP_VERSION__"
#define MySourceRoot "__SOURCE_ROOT__"
#define MyInstallerRoot "__INSTALLER_ROOT__"
#define MyOutputRoot "__OUTPUT_ROOT__"
#define MyOutputBaseName "__OUTPUT_BASENAME__"

[Setup]
AppId={{A68E32B0-4AA6-4B16-9364-B668731F7062}
AppName={cm:AppTitle}
AppVersion={#MyAppVersion}
AppPublisher=OpenAI
VersionInfoDescription=ChatGPT 安装助手
VersionInfoProductName=ChatGPT
DefaultDirName={%USERPROFILE|{localappdata}}\ChatGPT
DefaultGroupName=ChatGPT
OutputDir={#MyOutputRoot}
OutputBaseFilename={#MyOutputBaseName}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
DisableProgramGroupPage=yes
UninstallDisplayIcon={app}\_internal\app\ChatGPT.exe
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=lowest
UsePreviousAppDir=no
UsePreviousGroup=no
DisableDirPage=no
AppendDefaultDirName=no
UsePreviousTasks=no
Uninstallable=not VerifyFiles
CreateUninstallRegKey=not VerifyFiles

[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "zh"; MessagesFile: "{#MyInstallerRoot}\ChineseSimplified.isl"

[CustomMessages]
en.AppTitle=ChatGPT Setup Assistant
zh.AppTitle=ChatGPT 安装助手
en.ParentFolder=Select a parent folder. ChatGPT will be installed in its ChatGPT subfolder.
zh.ParentFolder=请选择父目录。应用将安装到所选目录下的 ChatGPT 文件夹。
en.TaskSkills=Install default offline skills (most skills require internet and will not work offline)
zh.TaskSkills=安装默认离线技能（大部分技能需要联网，离线环境下无法使用）
en.TaskChromeHost=Register @chrome native host
zh.TaskChromeHost=注册 @chrome 本机桥接
en.TaskCodexLinks=Register codex:// links for CLI /app
zh.TaskCodexLinks=注册用于 CLI /app 的 codex:// 链接
en.TaskAppShim=Install PowerShell shim for CLI /app (adds a module that overrides Get-AppxPackage; may conflict with the Microsoft Store version of ChatGPT)
zh.TaskAppShim=安装 CLI /app 的 PowerShell shim（会覆盖 Get-AppxPackage 命令，可能与已安装的商店版 ChatGPT 冲突）
en.TaskComputerUse=Repair Computer Use plugin layout
zh.TaskComputerUse=修复 Computer Use 插件布局
en.TaskChromeGuide=Open Chrome extension setup guide
zh.TaskChromeGuide=打开 Chrome 扩展设置引导
en.LaunchChatGPT=Launch ChatGPT
zh.LaunchChatGPT=启动 ChatGPT

[Files]
Source: "{#MySourceRoot}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Tasks]
Name: "skills"; Description: "{cm:TaskSkills}"
Name: "chromehost"; Description: "{cm:TaskChromeHost}"; Flags: unchecked
Name: "codexlinks"; Description: "{cm:TaskCodexLinks}"
Name: "appshim"; Description: "{cm:TaskAppShim}"; Flags: unchecked
Name: "computeruse"; Description: "{cm:TaskComputerUse}"
Name: "chromeguide"; Description: "{cm:TaskChromeGuide}"; Flags: unchecked

[Registry]
Root: HKCU; Subkey: "Software\Classes\codex"; ValueType: string; ValueName: ""; ValueData: "URL:Codex Protocol"; Flags: uninsdeletekey; Tasks: codexlinks; Check: not VerifyFiles
Root: HKCU; Subkey: "Software\Classes\codex"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""; Flags: uninsdeletekey; Tasks: codexlinks; Check: not VerifyFiles
Root: HKCU; Subkey: "Software\Classes\codex\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: """{app}\_internal\app\ChatGPT.exe"",0"; Flags: uninsdeletekey; Tasks: codexlinks; Check: not VerifyFiles
Root: HKCU; Subkey: "Software\Classes\codex\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\CodexLauncher.exe"" ""%1"""; Flags: uninsdeletekey; Tasks: codexlinks; Check: not VerifyFiles

[UninstallDelete]
Type: files; Name: "{userdocs}\WindowsPowerShell\Modules\CodexOfflineShim\CodexOfflineShim.psm1"
Type: files; Name: "{userdocs}\WindowsPowerShell\Modules\CodexOfflineShim\CodexOfflineShim.psd1"
Type: files; Name: "{userdocs}\WindowsPowerShell\Modules\CodexOfflineShim\sync-thread.js"
Type: dirifempty; Name: "{userdocs}\WindowsPowerShell\Modules\CodexOfflineShim"
Type: files; Name: "{userdocs}\PowerShell\Modules\CodexOfflineShim\CodexOfflineShim.psm1"
Type: files; Name: "{userdocs}\PowerShell\Modules\CodexOfflineShim\CodexOfflineShim.psd1"
Type: files; Name: "{userdocs}\PowerShell\Modules\CodexOfflineShim\sync-thread.js"
Type: dirifempty; Name: "{userdocs}\PowerShell\Modules\CodexOfflineShim"

[InstallDelete]
Type: files; Name: "{app}\Codex.exe"
Type: files; Name: "{app}\Codex.lnk"
Type: files; Name: "{app}\Setup Codex.vbs"
Type: files; Name: "{app}\Setup Codex.cmd"
Type: files; Name: "{app}\Launch Codex Offline.vbs"
Type: files; Name: "{app}\Launch Codex Offline.cmd"
Type: files; Name: "{app}\Sync Codex Skills.vbs"
Type: files; Name: "{app}\Sync Codex Skills.cmd"
Type: files; Name: "{app}\Repair Chrome Host.vbs"
Type: files; Name: "{app}\Repair Chrome Host.cmd"

[Icons]
Name: "{group}\ChatGPT"; Filename: "{app}\CodexLauncher.exe"; WorkingDir: "{app}"; IconFilename: "{app}\_internal\app\resources\icon-chatgpt.ico"; AppUserModelID: "OpenAI.Codex.Offline"; Check: not VerifyFiles
Name: "{autodesktop}\ChatGPT"; Filename: "{app}\CodexLauncher.exe"; WorkingDir: "{app}"; IconFilename: "{app}\_internal\app\resources\icon-chatgpt.ico"; AppUserModelID: "OpenAI.Codex.Offline"; Check: not VerifyFiles
Name: "{group}\{cm:AppTitle}"; Filename: "{app}\Setup ChatGPT.cmd"; IconFilename: "{app}\_internal\app\resources\icon-chatgpt.ico"; Check: not VerifyFiles

[Run]
Filename: "{app}\Setup ChatGPT.cmd"; Parameters: "{code:GetSetupCodexArgs} -NoLaunch"; Flags: skipifsilent shellexec
Filename: "{app}\CodexLauncher.exe"; Description: "{cm:LaunchChatGPT}"; Flags: nowait postinstall skipifsilent shellexec

[Code]
var
  PreviousInstallDir: String;

function VerifyFiles: Boolean;
begin
  Result := ExpandConstant('{param:VERIFYFILES|0}') = '1';
end;

procedure InitializeWizard;
var
  Candidate: String;
begin
  if VerifyFiles then
    exit;

  if RegQueryStringValue(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{#MyAppId}_is1',
    'InstallLocation', Candidate) and (Candidate <> '') and
    FileExists(AddBackslash(Candidate) + '_internal\app\ChatGPT.exe') and
    FileExists(AddBackslash(Candidate) + '_internal\app\resources\app.asar') then
  begin
    PreviousInstallDir := RemoveBackslashUnlessRoot(Candidate);
    WizardForm.DirEdit.Text := PreviousInstallDir;
  end
  else if not WizardSilent then
    WizardForm.SelectDirLabel.Caption := CustomMessage('ParentFolder');
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := (PageID = wpSelectDir) and (PreviousInstallDir <> '');
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  Target: String;
begin
  Result := True;
  if (CurPageID = wpSelectDir) and not WizardSilent and not VerifyFiles and
    (PreviousInstallDir = '') then
  begin
    Target := RemoveBackslashUnlessRoot(Trim(WizardDirValue));
    if (Target <> '') and (CompareText(ExtractFileName(Target), 'ChatGPT') <> 0) then
      Target := AddBackslash(Target) + 'ChatGPT';
    WizardForm.DirEdit.Text := Target;
  end;
end;

function GetSetupCodexArgs(Param: String): String;
begin
  Result := '-NonInteractive -Language ' + ActiveLanguage;
  if WizardIsTaskSelected('skills') then
    Result := Result + ' -InstallSkillSync';
  if WizardIsTaskSelected('chromehost') then
    Result := Result + ' -RegisterChromeHost';
  if WizardIsTaskSelected('appshim') then
    Result := Result + ' -InstallAppShim';
  if WizardIsTaskSelected('computeruse') then
    Result := Result + ' -RepairComputerUse';
  if WizardIsTaskSelected('chromeguide') then
    Result := Result + ' -OpenChromeGuide';
end;

procedure RemovePreviousDesktopShortcut;
var
  Shell, Shortcut: Variant;
  ShortcutPath, TargetPath: String;
begin
  ShortcutPath := ExpandConstant('{autodesktop}\Codex.lnk');
  if not FileExists(ShortcutPath) then
    exit;
  try
    Shell := CreateOleObject('WScript.Shell');
    Shortcut := Shell.CreateShortcut(ShortcutPath);
    TargetPath := Shortcut.TargetPath;
    if CompareText(TargetPath, ExpandConstant('{app}\CodexLauncher.exe')) = 0 then
      DeleteFile(ShortcutPath);
  except
    Log('Could not check the previous shortcut target: ' + GetExceptionMessage);
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  ExitCode: Integer;
  Params: String;
begin
  if (CurStep = ssPostInstall) and (PreviousInstallDir <> '') then
    RemovePreviousDesktopShortcut;
  if (CurStep = ssPostInstall) and WizardSilent and not VerifyFiles then
  begin
    Params := '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' +
      ExpandConstant('{app}\_internal\setup-codex-offline.ps1') + '" ' +
      GetSetupCodexArgs('') + ' -NoLaunch';
    if not Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
      Params, ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, ExitCode) then
      RaiseException('Failed to start ChatGPT setup');
    if ExitCode <> 0 then
      RaiseException('ChatGPT setup failed: ' + IntToStr(ExitCode));
  end;
end;
