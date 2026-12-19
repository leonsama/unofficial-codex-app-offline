[CmdletBinding()]
param(
    [string]$ConfigPath = 'config/offline-package.json'
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Resolve-AbsolutePath {
    param(
        [Parameter(Mandatory = $true)][string]$BasePath,
        [Parameter(Mandatory = $true)][string]$PathValue
    )

    if ([System.IO.Path]::IsPathRooted($PathValue)) {
        return [System.IO.Path]::GetFullPath($PathValue)
    }

    return [System.IO.Path]::GetFullPath((Join-Path $BasePath $PathValue))
}

$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = [System.IO.Path]::GetFullPath((Join-Path $scriptRoot '..'))
$configFile = Resolve-AbsolutePath -BasePath $repoRoot -PathValue $ConfigPath
$config = Get-Content -Path $configFile -Raw | ConvertFrom-Json
$mode = [string]$config.appSource.mode

if ($env:CODEX_PINNED_VERSION -or $env:CODEX_PINNED_SHA256) {
    $version = $env:CODEX_PINNED_VERSION
    if ($version -notmatch '^[0-9]+(\.[0-9]+){3}$' -or $env:CODEX_PINNED_SHA256 -notmatch '^[a-f0-9]{64}$') {
        throw 'Invalid pinned MSIX version or SHA256'
    }
    $tag = "offline-v$version"
    $name = 'OpenAI.Codex-x64.msix'
    [ordered]@{
        packageId = $config.packageId
        packageFamilyName = $config.appSource.packageFamilyName
        sourceMode = 'pinned_release'
        version = $version
        releaseTag = $tag
        releaseName = "$($config.appName) Offline $version"
        selected = @{
            fileName = $name
            href = "https://github.com/leonsama/unofficial-codex-app-offline/releases/download/$tag/$name"
            sha256 = $env:CODEX_PINNED_SHA256
        }
    } | ConvertTo-Json -Depth 4
    return
}

switch ($mode) {
    'rg_adguard' {
        $resolverJson = node (Join-Path $scriptRoot 'resolve-store-bundle-url.mjs') --package-family-name $config.appSource.packageFamilyName --ring $config.appSource.ring
        if ($LASTEXITCODE -ne 0) {
            throw 'The rg-adguard resolver failed.'
        }

        $resolved = $resolverJson | ConvertFrom-Json
        [ordered]@{
            packageId = $config.packageId
            sourceMode = $mode
            version = $resolved.version
            releaseTag = 'offline-v{0}' -f $resolved.version
            releaseName = '{0} Offline {1}' -f $config.appName, $resolved.version
            packageFamilyName = $resolved.packageFamilyName
            selected = $resolved.selected
        } | ConvertTo-Json -Depth 8
    }
    'official_cdn' {
        $resolverArgs = @('--package-family-name', $config.appSource.packageFamilyName)
        $cdnUrlProperty = $config.appSource.PSObject.Properties['cdnUrl']
        if ($null -ne $cdnUrlProperty -and -not [string]::IsNullOrWhiteSpace([string]$cdnUrlProperty.Value)) {
            $resolverArgs += @('--url', [string]$cdnUrlProperty.Value)
        }

        $resolverJson = node (Join-Path $scriptRoot 'resolve-official-cdn-url.mjs') @resolverArgs
        if ($LASTEXITCODE -ne 0) {
            throw 'The official CDN resolver failed.'
        }

        $resolved = $resolverJson | ConvertFrom-Json
        [ordered]@{
            packageId = $config.packageId
            sourceMode = $mode
            version = $resolved.version
            releaseTag = 'offline-v{0}' -f $resolved.version
            releaseName = '{0} Offline {1}' -f $config.appName, $resolved.version
            packageFamilyName = $resolved.packageFamilyName
            selected = $resolved.selected
        } | ConvertTo-Json -Depth 8
    }
    'installed_store' {
        $package = Get-AppxPackage -Name $config.packageId | Sort-Object Version -Descending | Select-Object -First 1
        if ($null -eq $package) {
            throw "Store package '$($config.packageId)' was not found on this machine."
        }

        [ordered]@{
            packageId = $config.packageId
            sourceMode = $mode
            version = $package.Version.ToString()
            releaseTag = 'offline-v{0}' -f $package.Version
            releaseName = '{0} Offline {1}' -f $config.appName, $package.Version
            packageFamilyName = $package.PackageFamilyName
            selected = $null
        } | ConvertTo-Json -Depth 8
    }
    default {
        throw "Unsupported app source mode: $mode"
    }
}
