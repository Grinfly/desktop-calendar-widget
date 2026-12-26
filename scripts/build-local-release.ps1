# Loads the current user's DPAPI-protected signing key for this build only.
$ErrorActionPreference = 'Stop'
$keyPath = Join-Path $env:LOCALAPPDATA 'CanDoSigning\updater.dpapi'
$secret = Get-Content -LiteralPath $keyPath | ConvertTo-SecureString
$prior = $env:TAURI_SIGNING_PRIVATE_KEY
$priorPassword = $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD
try {
    $env:TAURI_SIGNING_PRIVATE_KEY = [Net.NetworkCredential]::new('', $secret).Password
    $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ''
    & "$PSScriptRoot\build-windows.bat"
    if ($LASTEXITCODE) { throw 'Signed build failed' }
} finally {
    $env:TAURI_SIGNING_PRIVATE_KEY = $prior
    $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = $priorPassword
    $secret.Dispose()
}
