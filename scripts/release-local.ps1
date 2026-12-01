param([string]$Version, [string]$Feed, [string]$PublicKeyFile)
$ErrorActionPreference = 'Stop'
$root = (Get-Item (Join-Path $PSScriptRoot '..')).FullName
if (!$Version) { $Version = (Get-Content -Raw -LiteralPath (Join-Path $root 'package.json') | ConvertFrom-Json).version }
if (($Feed -or $PublicKeyFile) -and !($Feed -and $PublicKeyFile)) { throw 'Specify both Feed and PublicKeyFile for an external channel.' }
if ($Feed) {
    & (Join-Path $PSScriptRoot 'package.ps1') -Version $Version -Feed $Feed -PublicKeyFile $PublicKeyFile
    Write-Host 'External channel build ready. Sign and publish its manifest with release-manifest.mjs.'
    return
}
$keys = Join-Path $root '.tools\release-signing'
New-Item -ItemType Directory -Path $keys -Force | Out-Null
$identity = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
& icacls.exe $keys /inheritance:r /grant:r ("*" + $identity + ':(OI)(CI)F') | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not restrict the signing directory to this Windows account.' }
$keyFile = Join-Path $keys 'publisher-private.pem'
$publicFile = Join-Path $keys 'publisher-public.pem'
& node (Join-Path $PSScriptRoot 'release-key.mjs') $keyFile $publicFile
if ($LASTEXITCODE -ne 0) { throw 'Could not initialize local release keys.' }
$dir = New-Item -ItemType Directory -Path (Join-Path $root 'release\channel') -Force
$manifest = Join-Path $dir.FullName 'release.json'
$githubFeed = 'github://bear0range/mdReader'
& (Join-Path $PSScriptRoot 'package.ps1') -Version $Version -Feed $githubFeed -OfflineFeed ([Uri]$manifest).AbsoluteUri -PublicKeyFile $publicFile
$file = Join-Path $root ("release\Moye-$Version-win-x64-Setup.exe")
$githubDir = New-Item -ItemType Directory -Path (Join-Path $root "release\github\v$Version") -Force
$githubManifest = Join-Path $githubDir.FullName 'release.json'
$remoteUrl = "https://github.com/bear0range/mdReader/releases/download/v$Version/Moye-$Version-win-x64-Setup.exe"
& node (Join-Path $PSScriptRoot 'release-manifest.mjs') $Version $file $remoteUrl $keyFile $githubManifest
if ($LASTEXITCODE -ne 0) { throw 'Could not sign the GitHub Releases manifest.' }
& node (Join-Path $PSScriptRoot 'release-manifest.mjs') $Version $file ([Uri]$file).AbsoluteUri $keyFile $manifest
if ($LASTEXITCODE -ne 0) { throw 'Could not sign local release manifest.' }
Write-Host "Signed local channel: $manifest"
Write-Host "Signed GitHub release manifest: $githubManifest"
