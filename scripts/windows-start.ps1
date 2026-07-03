$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

$ProjectDir = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $ProjectDir

npm start
