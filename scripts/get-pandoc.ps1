$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$tools=Join-Path $root '.tools'
$target=Join-Path $tools 'pandoc'
New-Item -ItemType Directory -Path $target -Force | Out-Null
$archive=Join-Path $tools 'pandoc.zip'
Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/jgm/pandoc/releases/download/3.6.4/pandoc-3.6.4-windows-x86_64.zip' -OutFile $archive
if ((Get-FileHash -LiteralPath $archive).Hash -ne 'A9E5FEB3D56D2FB0E3E765D1C33B8EE6B72E6963D7DE31504EDEEC8CD1BE34B1'){throw 'Unexpected Pandoc archive checksum'}
tar.exe -xf $archive -C $target --strip-components=1
if ($LASTEXITCODE -ne 0){throw 'Pandoc extraction failed'}
& (Join-Path $target 'pandoc.exe') --version

