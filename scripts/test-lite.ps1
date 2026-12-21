param([Parameter(Mandatory)][string]$Lite)
$ErrorActionPreference='Stop'
$root = Join-Path ([IO.Path]::GetTempPath()) ('lite-test-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory $root | Out-Null
try {
    $exe=Join-Path $root 'test.exe'
    Copy-Item $Lite $exe
    $data=[Text.Encoding]::UTF8.GetBytes('{"version":1,"package":{"url":"https://example.invalid/setup.exe"},"officialConfig":{"features":{"a":true},"model":"new"},"offlineConfig":{"model":"专用","features":{"multi_agent":true},"list":[1,2]}}')
    $file=[IO.File]::OpenWrite($exe)
    try {
        $file.Position=$file.Length
        $file.Write($data,0,$data.Length)
        $file.Write([BitConverter]::GetBytes($data.Length),0,4)
        $file.Write([Text.Encoding]::ASCII.GetBytes('CDXCFG01'),0,8)
    } finally { $file.Dispose() }
    $check=Start-Process $exe -ArgumentList '--check-profile' -WindowStyle Hidden -PassThru -Wait
    if ($check.ExitCode) { throw 'Profile read failed' }
    # Load the exact EXE with its embedded dependency in a disposable Windows PowerShell process.
    $source=@'
$ErrorActionPreference='Stop'
$a=[Reflection.Assembly]::LoadFile($args[0])
$s=$a.GetManifestResourceStream('Tomlyn.dll')
$m=New-Object IO.MemoryStream
$s.CopyTo($m)
[void][Reflection.Assembly]::Load($m.ToArray())
$p=$a.GetType('Profile')::Read($args[0])
$dir=Split-Path $args[0]
$base=Join-Path $dir 'config.toml'
$custom=Join-Path $dir 'custom.config.toml'
$p.Write($dir,$true)
if ((Test-Path $custom) -or [IO.File]::ReadAllText($base) -notmatch 'multi_agent = true') { throw 'Expected single offline config' }
[IO.File]::WriteAllText($base,"model = 'old'`n[features]`na = false`nb = true")
[IO.File]::WriteAllText($custom,'keep = false')
$p.Write($dir,$false)
$doc=[IO.File]::ReadAllText($base)
if ($doc -notmatch 'new' -or $doc -notmatch 'a = true' -or $doc -notmatch 'b = true') {throw 'recursive merge failed'}
$p.Write($dir,$true)
$updated=[IO.File]::ReadAllText($base)
if ([IO.File]::ReadAllText($custom) -ne 'keep = false' -or $updated -notmatch 'multi_agent = true' -or $updated -notmatch 'b = true' -or $updated -notmatch '专用') { throw 'offline merge failed' }
if ($updated -notmatch '\r?\n\r?\n\[features\]' -or $updated -notmatch '(?m)^list\s*=') {throw "missing line breaks: $updated"}
$p.Write($dir,$true)
if ([IO.File]::ReadAllText($base) -ne $updated) {throw 'unstable formatting'}
$p.Offline.Clear()
$p.Write($dir,$true)
if ([IO.File]::ReadAllText($base) -ne $updated) {throw 'empty profile modified config'}
[IO.File]::WriteAllText($base,'[invalid')
try { $p.Write($dir,$false); throw 'invalid TOML accepted' } catch [System.Management.Automation.MethodInvocationException] {}
if ([IO.File]::ReadAllText($base) -ne '[invalid') { throw 'broken TOML overwritten' }
Add-Type -AssemblyName System.Windows.Forms
$w=[Activator]::CreateInstance($a.GetType('Wizard'),[object[]]@($p))
$flags=[Reflection.BindingFlags]'Instance,NonPublic'
function Read-WizardField($name) { $w.GetType().GetField($name,$flags).GetValue($w) }
function Invoke-WizardPage($name) { $w.GetType().GetMethod($name,$flags).Invoke($w,$null) }
try {
    Invoke-WizardPage LocationPage
    $folder=Read-WizardField folder
    $folder.Text=Join-Path $dir 'Custom App'
    Invoke-WizardPage AcceptLocation
    if ($w.GetType().GetProperty('InstallDir',$flags).GetValue($w,$null) -ne (Join-Path $folder.Text 'ChatGPT')) { throw 'Install folder lost' }
    $boxes=Read-WizardField tasks
    if (($boxes.Checked -join ',') -ne 'True,False,True,False,True,False') {throw 'Unexpected defaults'}
    Invoke-WizardPage Choose
    if (!(Read-WizardField existing).Checked) {throw 'Wrong radio default'}
    Invoke-WizardPage Confirm
    if ((Read-WizardField next).Enabled) {throw 'Missing confirmation'}
    (Read-WizardField confirm).Checked=$true
    if (!(Read-WizardField next).Enabled) {throw 'Confirmation did not enable apply'}
    Invoke-WizardPage Choose
    (Read-WizardField reinstall).Checked=$true
    if ((Read-WizardField existing).Checked) {throw 'Radio buttons not exclusive'}
    Invoke-WizardPage LocationPage
    if ($folder.Text -ne (Join-Path $dir 'Custom App')) {throw 'Directory selection was reset'}
    Invoke-WizardPage AcceptLocation
    if ((Read-WizardField existing).Checked) {throw 'Reinstall would update config only'}
} finally { $w.Dispose() }
'@
    $testFile=Join-Path $root 'test.ps1'
    [IO.File]::WriteAllText($testFile,$source,[Text.UTF8Encoding]::new($true))
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File $testFile $exe
    if($LASTEXITCODE) {throw 'Profile write probe failed'}
    Write-Host 'Lite overlay, merge and formatting tests passed.'
} finally {
    if ($root -like '*lite-test-*') {Remove-Item -LiteralPath $root -Recurse -Force}
}
