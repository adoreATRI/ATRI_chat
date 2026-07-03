param(
  [ValidateSet("auto", "cuda", "cpu")]
  [string]$Device = "auto",
  [switch]$SetupTts
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

$ProjectDir = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $ProjectDir

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Node.js 22.12+ is required. Install it from https://nodejs.org/ and reopen PowerShell."
}

if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
  throw "npm was not found. Reinstall Node.js and make sure npm is enabled."
}

$nodeVersion = node -p "process.versions.node"
Write-Host "Node.js $nodeVersion"

npm install

$ConfigDir = Join-Path $ProjectDir "Data\config"
New-Item -ItemType Directory -Force $ConfigDir | Out-Null

$SecretPath = Join-Path $ConfigDir "secret.env"
$SecretExamplePath = Join-Path $ConfigDir "secret.env.example"

if ((-not (Test-Path $SecretPath)) -and (Test-Path $SecretExamplePath)) {
  Copy-Item $SecretExamplePath $SecretPath
  Write-Host "Created Data\config\secret.env. Fill AI_BASE_URL and AI_API_KEY before chatting."
}

if ($SetupTts) {
  npm run setup:tts -- --device $Device
} else {
  Write-Host "Skipped Bert-VITS2 setup. Add -SetupTts when local voice weights are ready."
}

Write-Host "Setup complete. Start with .\scripts\windows-start.ps1"
