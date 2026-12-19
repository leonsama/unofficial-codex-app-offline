param([Parameter(Mandatory)][string]$OutputPath)
$ErrorActionPreference = 'Stop'
$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$lib = 'tomlyn\0.18.0\lib\netstandard2.0\Tomlyn.dll'
$dll = Join-Path $HOME ".nuget\packages\$lib"
if (!(Test-Path $dll)) {
    $cache = Join-Path $PSScriptRoot '..\build\tomlyn'
    New-Item -ItemType Directory -Force -Path $cache | Out-Null
    $dll = Join-Path $cache 'lib\netstandard2.0\Tomlyn.dll'
    if (!(Test-Path $dll)) {
        Invoke-WebRequest 'https://api.nuget.org/v3-flatcontainer/tomlyn/0.18.0/tomlyn.0.18.0.nupkg' -OutFile "$cache\tomlyn.zip"
        Expand-Archive "$cache\tomlyn.zip" $cache -Force
    }
}
if ((Get-FileHash $dll).Hash -ne '50B9CD5A6C284DE18F28BBCBE9BD291151A99B06B332EBD676B44A523E168DB3') { throw 'Unexpected Tomlyn binary' }
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $OutputPath) | Out-Null
$files = (Get-ChildItem "$PSScriptRoot\..\installer\lite\*.cs").FullName
& "$framework\csc.exe" /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 "/out:$OutputPath" "/reference:$framework\netstandard.dll" "/reference:$dll" "/resource:$dll,Tomlyn.dll" /reference:System.Web.Extensions.dll /reference:System.Net.Http.dll $files
if ($LASTEXITCODE) { throw 'Lite build failed' }
