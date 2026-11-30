param([Parameter(Mandatory)][string]$InstallRoot, [Parameter(Mandatory)][string]$DataDir)
$ErrorActionPreference = 'Stop'
$env:MOYE_DATA_DIR = $DataDir
$launcher = Start-Process -FilePath (Join-Path $InstallRoot 'Moye.exe') -PassThru -WindowStyle Hidden
$profile = Join-Path $DataDir 'browser'
try {
    $deadline = (Get-Date).AddSeconds(60)
    $window = $null
    while ((Get-Date) -lt $deadline -and !$window -and !$launcher.HasExited) {
        foreach ($candidate in (Get-CimInstance Win32_Process -Filter "Name='msedge.exe' OR Name='chrome.exe'")) {
            if (!$candidate.CommandLine -or !$candidate.CommandLine.Contains($profile)) { continue }
            $proc = Get-Process -Id $candidate.ProcessId -ErrorAction SilentlyContinue
            if ($proc -and $proc.MainWindowHandle -ne 0 -and $proc.MainWindowTitle.Contains([string][char]0x58A8)) {
                $window = $proc
                break
            }
        }
        if (!$window) { Start-Sleep -Milliseconds 400 }
    }
    if (!$window) { throw 'Could not find the installed editor window with its expected page title.' }
    $service = Get-CimInstance Win32_Process -Filter "Name='node.exe' AND ParentProcessId=$($launcher.Id)" | Select-Object -First 1
    if (!$service) { throw 'No owned service process was found.' }
    if (!$window.CloseMainWindow()) { throw 'Failed to close the application window.' }
    if (!$launcher.WaitForExit(20000)) { throw 'Closing the editor did not stop the launcher.' }
    if ($launcher.ExitCode -ne 0) { throw "Launcher returned $($launcher.ExitCode)." }
    if (Get-Process -Id $service.ProcessId -ErrorAction SilentlyContinue) { throw 'Local service remained active after close.' }
    Write-Host 'PASS packaged editor window opened, rendered its page title and closed its local service.'
} finally {
    if (!$launcher.HasExited) {
        $owned = Get-CimInstance Win32_Process -Filter "ParentProcessId=$($launcher.Id)"
        foreach ($child in $owned) { Stop-Process -Id $child.ProcessId -Force -ErrorAction SilentlyContinue }
        Stop-Process -Id $launcher.Id -Force -ErrorAction SilentlyContinue
    }
}
