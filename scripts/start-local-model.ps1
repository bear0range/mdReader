$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$base=Join-Path $root '.tools/live-ai'
$runtime=Join-Path $base 'runtime/ollama.exe'
if (!(Test-Path -LiteralPath $runtime)) { throw 'Portable Ollama not found. Use an existing Ollama service, or install Ollama and pull the chosen model.' }
$env:OLLAMA_MODELS=Join-Path $base 'models'
$env:OLLAMA_HOST='127.0.0.1:11287'
$env:OLLAMA_NO_CLOUD='1'
$env:OLLAMA_NUM_PARALLEL='1'
$env:USERPROFILE=Join-Path $base 'profile'
$env:LOCALAPPDATA=$env:USERPROFILE
$env:APPDATA=$env:USERPROFILE
Write-Host 'Moye model settings: Ollama / http://127.0.0.1:11287 / qwen2.5:0.5b'
Write-Host 'Press Ctrl+C in this terminal to stop the local model service.'
& $runtime serve
exit $LASTEXITCODE
