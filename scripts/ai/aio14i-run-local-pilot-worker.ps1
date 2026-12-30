[CmdletBinding()]
param([switch]$ApproveLocalSyntheticProbe)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
if (-not $ApproveLocalSyntheticProbe) { throw 'Explicit local synthetic inference approval required.' }
Set-Location C:\Opossum-Allocation-Review
$path = Join-Path $env:LOCALAPPDATA 'OPOSSUM\AI-Runtime\primary-pilot\worker.dpapi'
$secret = ConvertTo-SecureString (Get-Content -LiteralPath $path -Raw).Trim()
$ptr = [IntPtr]::Zero
try {
  if ($env:OPOSSUM_AI_PILOT_APP_SECRET -or $env:OPOSSUM_AI_PILOT_WORKER_SECRET -or $env:OPOSSUM_AI_PRIMARY_PILOT) { throw 'Unexpected inherited pilot environment.' }
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
  $env:OPOSSUM_AI_PILOT_WORKER_SECRET = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
  if ($env:OPOSSUM_AI_PILOT_WORKER_SECRET -notmatch '^[a-f0-9]{64}$') { throw 'Protected worker credential invalid.' }
  $env:OPOSSUM_AI_PRIMARY_PILOT = '1'
  node --conditions=react-server --import tsx scripts/ai/aio14i-primary-worker.cjs --approve-local-synthetic-probe
  if ($LASTEXITCODE -ne 0) { throw 'Worker stopped. Preserve state; do not retry blindly.' }
} finally {
  Remove-Item Env:OPOSSUM_AI_PILOT_WORKER_SECRET -ErrorAction SilentlyContinue
  Remove-Item Env:OPOSSUM_AI_PRIMARY_PILOT -ErrorAction SilentlyContinue
  if ($ptr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
  $secret.Dispose()
}
