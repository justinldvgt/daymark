# Runs the real thing on Windows: service, server and tracker. Used by GitHub Actions.
# It installs and removes the background service, so don't run it on a PC that uses Daymark.
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$url = 'http://localhost:4700'
$dist = "$PSScriptRoot\..\tracker\windows\dist"
$temp = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { $env:TEMP }
$env:DAYMARK_HOME = Join-Path $temp 'daymark-check'
function Wait-Until($what, [scriptblock]$test) {
  foreach ($i in 1..60) { if (& $test) { "ok    $what"; return }; Start-Sleep -Milliseconds 500 }
  throw "FAIL  $what"
}
function Test-Server { try { (Invoke-WebRequest $url -TimeoutSec 2).StatusCode -eq 200 } catch { $false } }

npm run service install
Wait-Until 'the service starts the server' { Test-Server }
$key = (Invoke-RestMethod "$url/api/devices" -Method Post -ContentType 'application/json' -Body '{"name":"CI"}').key
& "$dist\Check.exe" $url $key $env:DAYMARK_HOME

$tracker = Start-Process "$dist\Daymark.exe" -PassThru
Wait-Until 'the tracker sends its waiting events' { (Get-Content "$env:DAYMARK_HOME\queue.json" -Raw).Trim() -eq '[]' }
if ($tracker.HasExited) { throw 'The tracker ended by itself.' }

# Real input has to arrive at the server within two looks of the tracker.
Add-Type -Name Mouse -Namespace Win -MemberDefinition '[DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, uint d, System.IntPtr e);'
$start = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
foreach ($i in 1..70) { [Win.Mouse]::mouse_event(1, $(if ($i % 2) { 5 } else { -5 }), 0, 0, [IntPtr]::Zero); Start-Sleep 1 }
Wait-Until 'moving the mouse is recorded' { $s = (Invoke-RestMethod "$url/api/live").segments; $s -and ($s | Measure-Object end -Maximum).Maximum -ge $start }
Stop-Process $tracker

node -e "fetch('$url/api/live').then(r => r.json()).then(l => process.exit(l.work + l.leisure > 0 ? 0 : 1))"
npm run service uninstall
Wait-Until 'removing the service stops the server' { -not (Test-Server) }
