param([Parameter(Mandatory)][string]$InstallRoot, [Parameter(Mandatory)][string]$DataDir, [string]$UpgradeSetup)
$ErrorActionPreference = 'Stop'
$titlePrefix = [string][char]0x58A8 + [string][char]0x9875
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public class MoyeTestWindow {
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    private static extern int GetLongPathName(string path, StringBuilder result, int size);
    public static string FullPath(string path) {
        var result = new StringBuilder(32768);
        if (GetLongPathName(System.IO.Path.GetFullPath(path), result, result.Capacity)==0)
            throw new System.ComponentModel.Win32Exception();
        return result.ToString().TrimEnd('\\');
    }
    public IntPtr Handle;
    public int Owner;
    public string Title;
    private delegate bool Visitor(IntPtr h, IntPtr unused);
    [DllImport("user32.dll")] private static extern bool EnumWindows(Visitor visitor, IntPtr unused);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] private static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern int GetWindowText(IntPtr h, StringBuilder text, int length);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr h, out int owner);
    [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
    public void Close() {
        if (!PostMessage(Handle, 0x10, IntPtr.Zero, IntPtr.Zero)) throw new InvalidOperationException("Window close failed");
    }
    public static MoyeTestWindow[] Visible() {
        var result = new List<MoyeTestWindow>();
        EnumWindows(delegate(IntPtr h, IntPtr unused) {
            if (!IsWindowVisible(h) || IsIconic(h) || MonitorFromWindow(h, 0) == IntPtr.Zero) return true;
            var text = new StringBuilder(1024);
            GetWindowText(h, text, text.Capacity);
            int owner;
            GetWindowThreadProcessId(h, out owner);
            result.Add(new MoyeTestWindow { Handle=h, Owner=owner, Title=text.ToString() });
            return true;
        }, IntPtr.Zero);
        return result.ToArray();
    }
}
"@
$DataDir = [MoyeTestWindow]::FullPath($DataDir)
$InstallRoot = [MoyeTestWindow]::FullPath($InstallRoot)
$tempBase = [MoyeTestWindow]::FullPath([IO.Path]::GetTempPath()) + '\'
if (!$DataDir.StartsWith($tempBase, [StringComparison]::OrdinalIgnoreCase) -or
    !$InstallRoot.StartsWith($tempBase, [StringComparison]::OrdinalIgnoreCase)) {
    throw "Run this test against temporary installation and data directories below $tempBase."
}
$env:MOYE_DATA_DIR = $DataDir
$env:MOYE_WORKSPACE = $null
$profile = Join-Path $DataDir 'browser'

function Get-TestBrowsers {
    Get-CimInstance Win32_Process -Filter "Name='msedge.exe' OR Name='chrome.exe'" |
        Where-Object { $_.CommandLine -and $_.CommandLine.Contains($DataDir) }
}
function Get-TestHash([string]$File) {
    $digest = [Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($digest.ComputeHash([IO.File]::ReadAllBytes($File))).Replace('-', '') }
    finally { $digest.Dispose() }
}
function Start-TestRound([int]$Round) {
    $watch = [Diagnostics.Stopwatch]::StartNew()
    $launcher = Start-Process -FilePath (Join-Path $InstallRoot 'Moye.exe') -PassThru -WindowStyle Hidden
    try {
        $window = $null
        while ($watch.Elapsed.TotalSeconds -lt 20 -and !$window) {
            $browserIds = @((Get-TestBrowsers) | ForEach-Object { [int]$_.ProcessId })
            $window = [MoyeTestWindow]::Visible() | Where-Object {
                ($_.Owner -in $browserIds -or $_.Owner -eq $launcher.Id) -and $_.Title.StartsWith($titlePrefix)
            } | Select-Object -First 1
            if ($launcher.HasExited) {
                throw "Launch $Round exited $($launcher.ExitCode) after $($watch.ElapsedMilliseconds) ms; owned browser PIDs [$($browserIds -join ',')], editor window found=$([bool]$window)."
            }
            if (!$window) { Start-Sleep -Milliseconds 200 }
        }
        if (!$window) { throw "Launch $Round did not render the editor title within 20 seconds." }
        $service = Get-CimInstance Win32_Process -Filter "Name='node.exe' AND ParentProcessId=$($launcher.Id)" | Select-Object -First 1
        if (!$service) { throw "Launch $Round has a window without a live local service." }
        $port = $null
        $pattern = '^\s*TCP\s+127\.0\.0\.1:(\d+)\s+0\.0\.0\.0:0\s+\S+\s+' + $service.ProcessId + '\s*$'
        $routes = & netstat.exe -ano -p TCP
        foreach ($line in $routes) { if ($line -match $pattern) { $port = $Matches[1]; break } }
        $debugFile = Join-Path $profile 'DevToolsActivePort'
        if (!$port -and $Round -eq 3 -and (Test-Path -LiteralPath $debugFile)) {
            $debugPort = [int](Get-Content -LiteralPath $debugFile -TotalCount 1)
            $targets = Invoke-RestMethod -UseBasicParsing -Uri ("http://127.0.0.1:" + $debugPort + '/json/list') -TimeoutSec 3
            $appPage = $targets | Where-Object { $_.type -eq 'page' -and $_.title.StartsWith($titlePrefix) } | Select-Object -First 1
            if ($appPage -and $appPage.url -match '^http://127\.0\.0\.1:(\d+)') { $port = $Matches[1] }
        }
        if (!$port) {
            $appCommand = (Get-TestBrowsers | Where-Object { $_.ProcessId -eq $window.Owner }).CommandLine
            if ($appCommand -match '--app="?http://127\.0\.0\.1:(\d+)') { $port = $Matches[1] }
        }
        if (!$port) {
            $ownedRoutes = $routes | Where-Object { $_ -match ('\s' + $service.ProcessId + '\s*$') }
            throw "Launch $Round has no local listener for PID $($service.ProcessId); launcher exited=$($launcher.HasExited), routes=[$ownedRoutes]."
        }
        $workspace = Invoke-RestMethod -UseBasicParsing -Uri ("http://127.0.0.1:" + $port + '/api/workspace') -TimeoutSec 3
        if (!$workspace.root.StartsWith($DataDir + '\', [StringComparison]::OrdinalIgnoreCase)) { throw "Launch $Round returned a different workspace." }
        if ($UpgradeSetup -and $Round -eq 1) {
            $pointer = Join-Path $InstallRoot 'current.txt'
            $before = Get-Content -LiteralPath $pointer -TotalCount 1
            $log = Join-Path $DataDir 'upgrade-test.log'
            $install = Start-Process -FilePath $UpgradeSetup -ArgumentList ('--quiet --no-shortcut --root "' + $InstallRoot + '"') -Wait -PassThru -WindowStyle Hidden -RedirectStandardError $log
            if ($install.ExitCode -ne 0) { throw ("Active upgrade failed: " + (Get-Content -Raw -LiteralPath $log)) }
            $after = Get-Content -LiteralPath $pointer -TotalCount 1
            if ($before -eq $after) { throw 'Active upgrade did not activate the new version.' }
            $newFolder = Join-Path $InstallRoot ('versions\' + $after)
            $currentHash = Get-TestHash (Join-Path $InstallRoot 'Moye.exe')
            $expectedHash = Get-TestHash (Join-Path $newFolder 'Moye.exe')
            if ($currentHash -ne $expectedHash) { throw 'Active upgrade left the old launcher in place.' }
            $oldVersion = (Get-Content -Raw -LiteralPath (Join-Path $InstallRoot ('versions\' + $before + '\version.json')) | ConvertFrom-Json).version
            $newVersion = (Get-Content -Raw -LiteralPath (Join-Path $newFolder 'version.json') | ConvertFrom-Json).version
            $running = Invoke-RestMethod -UseBasicParsing ("http://127.0.0.1:" + $port + '/api/updates')
            if ($running.version -ne $oldVersion -or $oldVersion -eq $newVersion) { throw 'Active service was interrupted or fixture versions are equal.' }
            Write-Host "PASS active upgrade $oldVersion to $newVersion, replaced launcher hash $currentHash; original service still responds."
        }
        Start-Sleep -Milliseconds 750
        $stillVisible = [MoyeTestWindow]::Visible() | Where-Object Handle -eq $window.Handle
        if (!$stillVisible -or $launcher.HasExited) { throw "Launch $Round disappeared after initial render." }
        $window.Close()
        if (!$launcher.WaitForExit(12000)) { throw "Launch $Round did not stop after the editor window closed." }
        if ($launcher.ExitCode -ne 0) { throw "Launch $Round returned $($launcher.ExitCode)." }
        if (Get-Process -Id $service.ProcessId -ErrorAction SilentlyContinue) { throw "Launch $Round left its service running." }
        Write-Host "PASS window $Round (launcher $($launcher.Id), window owner $($window.Owner), service $($service.ProcessId), HTTP $port)"
    } finally {
        if (!$launcher.HasExited) {
            Get-CimInstance Win32_Process -Filter "Name='node.exe' AND ParentProcessId=$($launcher.Id)" |
                ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
            Stop-Process -Id $launcher.Id -Force -ErrorAction SilentlyContinue
        }
    }
}
try {
    Start-TestRound 1
    Start-TestRound 2
    # Chromium may already own this profile in another background process. Force that case.
    $browser = @((Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'),
                 (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe')) |
                 Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    if (!$browser) { throw 'No suitable test browser.' }
    $prewarmArgs = '--user-data-dir="' + $profile + '" --app=about:blank --remote-debugging-address=127.0.0.1 --remote-debugging-port=0 --no-first-run --no-default-browser-check --disable-background-mode --disable-features=msEdgeFirstRunExperience'
    Start-Process -FilePath $browser -ArgumentList $prewarmArgs -WindowStyle Hidden
    $wait = [Diagnostics.Stopwatch]::StartNew()
    do {
        $owners = @((Get-TestBrowsers) | Where-Object { $_.CommandLine -notmatch '--type=' })
        if (!$owners) { Start-Sleep -Milliseconds 200 }
    } while (!$owners -and $wait.Elapsed.TotalSeconds -lt 10)
    if (!$owners) { throw 'Could not prepare a browser process owning the test profile.' }
    Start-Sleep -Milliseconds 800
    Write-Host "Seeded persistent browser profile using PID $($owners[0].ProcessId)"
    Start-TestRound 3
} finally {
    # Only processes carrying this unique temporary data directory can match.
    Get-TestBrowsers | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}
