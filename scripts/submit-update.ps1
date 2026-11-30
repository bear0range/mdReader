param([Parameter(Mandatory=$true)][string]$Message,[Parameter(Mandatory=$true)][string[]]$Paths)
$ErrorActionPreference='Stop'
$root=(Get-Item (Join-Path $PSScriptRoot '..')).FullName
Set-Location -LiteralPath $root
$trusted=$root.Replace('\','/')
function ProjectGit {
    & git -c "safe.directory=$trusted" @args
    if ($LASTEXITCODE -ne 0) { throw 'Git operation failed. Check the preceding output.' }
}
$remote=ProjectGit remote get-url origin
if ($remote -notin @('https://github.com/bear0range/mdReader.git','git@github.com:bear0range/mdReader.git')) { throw 'Expected origin bear0range/mdReader.' }
$branch=ProjectGit symbolic-ref --short HEAD
pnpm run check
if ($LASTEXITCODE -ne 0) { throw 'Checks failed.' }
ProjectGit add -- @Paths
ProjectGit diff --cached --check -- @Paths
ProjectGit commit --only -m $Message -- @Paths
ProjectGit push --set-upstream origin $branch
