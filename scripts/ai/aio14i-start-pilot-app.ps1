[CmdletBinding()]
param([switch]$ApprovePilotApplication)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
if (-not $ApprovePilotApplication) { throw 'Explicit pilot application approval required.' }
Set-Location C:\Opossum-Allocation-Review
$path = Join-Path $env:LOCALAPPDATA 'OPOSSUM\AI-Runtime\primary-pilot\app.dpapi'
$secret = ConvertTo-SecureString (Get-Content -LiteralPath $path -Raw).Trim()
$ptr = [IntPtr]::Zero
try {
  if ($env:OPOSSUM_AI_PILOT_APP_SECRET -or $env:OPOSSUM_AI_PILOT_WORKER_SECRET -or $env:OPOSSUM_AI_PRIMARY_PILOT) { throw 'Unexpected inherited pilot environment.' }
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
  $env:OPOSSUM_AI_PILOT_APP_SECRET = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
  if ($env:OPOSSUM_AI_PILOT_APP_SECRET -notmatch '^[a-f0-9]{64}$') { throw 'Protected application credential invalid.' }
  $env:OPOSSUM_AI_PRIMARY_PILOT = '1'
  npm run dev -- --hostname 127.0.0.1 --port 3001
} finally {
  Remove-Item Env:OPOSSUM_AI_PILOT_APP_SECRET -ErrorAction SilentlyContinue
  Remove-Item Env:OPOSSUM_AI_PRIMARY_PILOT -ErrorAction SilentlyContinue
  if ($ptr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
  $secret.Dispose()
}
