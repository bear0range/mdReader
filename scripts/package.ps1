param(
    [string]$Version,
    [string]$Feed,
    [string]$OfflineFeed,
    [string]$PublicKeyFile,
    [string]$PandocPath,
    [string]$ServerBundle
)
$ErrorActionPreference = 'Stop'
$root = (Get-Item (Join-Path $PSScriptRoot '..')).FullName
if (!$Version) { $Version = (Get-Content -Raw -LiteralPath (Join-Path $root 'package.json') | ConvertFrom-Json).version }
if ($Version -notmatch '^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$') { throw 'Use a three-part numeric version.' }
if ([bool]$Feed -ne [bool]$PublicKeyFile) { throw 'Supply both Feed and PublicKeyFile to enable signed updates.' }
if ($Feed -and $Feed -cne 'github://bear0range/mdReader' -and (([Uri]$Feed).Scheme -notin @('https','file'))) { throw 'Choose the project GitHub Releases channel, HTTPS or an offline file URI.' }
if ($OfflineFeed -and ($Feed -cne 'github://bear0range/mdReader' -or ([Uri]$OfflineFeed).Scheme -ne 'file')) { throw 'An offline fallback requires the GitHub channel and a file URI.' }
if (!$PandocPath) { $PandocPath = Join-Path $root '.tools\pandoc\pandoc.exe' }
if (!$ServerBundle) { $ServerBundle = Join-Path $root '.tools\build\server.mjs' }
$node = (Get-Command node.exe -CommandType Application).Source
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
foreach ($file in @($compiler, $PandocPath, $ServerBundle, (Join-Path $root 'dist\index.html'))) {
    if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "Missing packaging input: $file" }
}
$release = Join-Path $root 'release'
$scratch = Join-Path $root ('.tools\package-' + [Guid]::NewGuid().ToString('N'))
$stage = Join-Path $scratch 'app'
New-Item -ItemType Directory -Path $stage -Force | Out-Null
New-Item -ItemType Directory -Path $release -Force | Out-Null
try {
    Copy-Item -LiteralPath $node -Destination (Join-Path $stage 'node.exe')
    Get-ChildItem -LiteralPath (Split-Path -Parent $node) -Filter '*.dll' -File | Copy-Item -Destination $stage
    Copy-Item -LiteralPath $PandocPath -Destination (Join-Path $stage 'pandoc.exe')
    Copy-Item -LiteralPath $ServerBundle -Destination (Join-Path $stage 'server.mjs')
    Copy-Item -LiteralPath (Join-Path $root 'dist') -Destination (Join-Path $stage 'dist') -Recurse
    $playwright = & $node -p "require('node:path').dirname(require.resolve('playwright-core/package.json',{paths:[process.argv[1]]}))" $root
    if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $playwright -PathType Container)) { throw 'Missing playwright-core PDF runtime.' }
    $runtimeModules = New-Item -ItemType Directory -Path (Join-Path $stage 'node_modules')
    Copy-Item -LiteralPath $playwright -Destination (Join-Path $runtimeModules.FullName 'playwright-core') -Recurse
    $notices = New-Item -ItemType Directory -Path (Join-Path $stage 'licenses')
    Get-ChildItem -LiteralPath (Split-Path -Parent $PandocPath) -File | Where-Object { $_.Name -match '^(COPYING|COPYRIGHT|LICENSE)' } | Copy-Item -Destination $notices.FullName
    $nodeLicense = Join-Path (Split-Path -Parent $node) 'LICENSE'
    if (Test-Path -LiteralPath $nodeLicense) { Copy-Item -LiteralPath $nodeLicense -Destination (Join-Path $notices 'Node-LICENSE.txt') }
    $modules = Join-Path $root 'node_modules\.pnpm'
    if (Test-Path -LiteralPath $modules) {
        $licenseText = New-Object Text.StringBuilder
        foreach ($pkg in (Get-ChildItem -LiteralPath $modules -Directory)) {
            $pkgName = ($pkg.Name -split '@(?=\d)',2)[0].Replace('+','\')
            $dep = Join-Path $pkg.FullName ('node_modules\' + $pkgName)
            if (Test-Path -LiteralPath $dep -PathType Container) {
                Get-ChildItem -LiteralPath $dep -Filter 'LICENSE*' -File | ForEach-Object {
                    [void]$licenseText.AppendLine($pkg.Name + ' / ' + $_.Name)
                    [void]$licenseText.AppendLine([IO.File]::ReadAllText($_.FullName))
                    [void]$licenseText.AppendLine()
                }
            }
        }
        [IO.File]::WriteAllText((Join-Path $notices 'JavaScript-LICENSES.txt'), $licenseText.ToString())
    }
    $info = @{version = $Version}
    if ($Feed) {
        $info.feed = $Feed
        if ($OfflineFeed) { $info.offlineFeed = $OfflineFeed }
        $info.publicKey = [IO.File]::ReadAllText((Resolve-Path -LiteralPath $PublicKeyFile).Path)
    }
    [IO.File]::WriteAllText((Join-Path $stage 'version.json'), ($info | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))
    $icon = "/win32icon:$root\desktop\moye.ico"
    & $compiler /nologo /codepage:65001 /optimize+ /target:winexe /platform:x64 $icon "/win32manifest:$root\desktop\app.manifest" "/out:$stage\Moye.exe" /r:System.Web.Extensions.dll /r:System.Windows.Forms.dll /r:System.Management.dll (Join-Path $root 'desktop\Launcher.cs') (Join-Path $root 'desktop\FileSession.cs')
    if ($LASTEXITCODE -ne 0) { throw 'Launcher compilation failed.' }
    $stub = Join-Path $scratch 'setup.exe'
    $sources = @('Setup.cs','InstallFiles.cs','InstallMaintenance.cs','InstallIntegration.cs','InstallAssociations.cs','InstallDialog.cs') | ForEach-Object { Join-Path $root ('desktop\' + $_) }
    & $compiler /nologo /codepage:65001 /optimize+ /target:winexe /platform:x64 $icon "/win32manifest:$root\desktop\app.manifest" "/resource:$root\desktop\legacy-1.0.1.json.gz,moye.legacy" "/out:$stub" /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll /r:Microsoft.CSharp.dll /r:System.Web.Extensions.dll /r:System.Windows.Forms.dll /r:System.Drawing.dll $sources
    if ($LASTEXITCODE -ne 0) { throw 'Installer compilation failed.' }
    Copy-Item -LiteralPath $stub -Destination (Join-Path $stage 'Uninstall.exe')
    & $node (Join-Path $root 'desktop\inventory.mjs') $stage
    if ($LASTEXITCODE -ne 0) { throw 'Could not build owned-file inventory.' }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = Join-Path $scratch 'app.zip'
    [IO.Compression.ZipFile]::CreateFromDirectory($stage, $zip, [IO.Compression.CompressionLevel]::Optimal, $false)
    $output = [IO.File]::Open($stub, [IO.FileMode]::Append)
    try {
        $archive = [IO.File]::OpenRead($zip)
        try {
            $archive.CopyTo($output)
            $footer = [BitConverter]::GetBytes([int64]$archive.Length)
            $output.Write($footer, 0, $footer.Length)
        } finally { $archive.Dispose() }
    } finally { $output.Dispose() }
    $destination = Join-Path $release "Moye-$Version-win-x64-Setup.exe"
    Copy-Item -LiteralPath $stub -Destination $destination -Force
    Get-FileHash -LiteralPath $destination -Algorithm SHA256 | Format-List Path,Hash
} finally {
    $verified = (Resolve-Path -LiteralPath $scratch).Path
    if ($verified.StartsWith((Join-Path $root '.tools\package-'), [StringComparison]::OrdinalIgnoreCase)) {
        Remove-Item -LiteralPath $verified -Recurse -Force
    }
}
