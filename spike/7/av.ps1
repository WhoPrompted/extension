# Spike #7: Microsoft Defender state. Modes: snapshot | enable | history. Never merged.
param([Parameter(Mandatory)][ValidateSet('snapshot', 'enable', 'history', 'eicar')] $Mode, [string] $Label = $Mode)
$ErrorActionPreference = 'Continue'
if ($Mode -eq 'enable') {
  Write-Host '--- turning protection back on and removing the C:\ and D:\ exclusions'
  try { Set-Service WinDefend -StartupType Automatic; Start-Service WinDefend } catch { Write-Host "WinDefend: $_" }
  $on = @{ DisableRealtimeMonitoring = $false; DisableScriptScanning = $false; DisableBehaviorMonitoring = $false; DisableIOAVProtection = $false; DisableBlockAtFirstSeen = $false; DisableArchiveScanning = $false }
  foreach ($k in $on.Keys) { $p = @{ $k = $on[$k] }; try { Set-MpPreference -ErrorAction Stop @p } catch { Write-Host "Set-MpPreference $k : $_" } }
  try { Remove-MpPreference -ExclusionPath 'C:\', 'D:\' -ErrorAction Stop } catch { Write-Host "Remove-MpPreference: $_" }
  $atp = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows Advanced Threat Protection'
  if (Test-Path $atp) { Write-Host "ATP policy key: $((Get-ItemProperty $atp | Out-String))" }
  try { Update-MpSignature -ErrorAction Stop; Write-Host 'signatures updated' } catch { Write-Host "Update-MpSignature: $_" }
  Start-Sleep -Seconds 5
}
if ($Mode -eq 'eicar') {
  # Independent check that real-time protection acts: the standard EICAR test string (split here so this file is not itself flagged).
  $e = 'X5O!P%@AP[4\PZX54(P^)7CC)7}$' + 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'
  $f = Join-Path $env:RUNNER_TEMP 'eicar-spike7.txt'
  try { Set-Content -Path $f -Value $e -ErrorAction Stop } catch { Write-Host "EICAR write blocked: $_" }
  Start-Sleep -Seconds 10
  Write-Host ("EICAR file still present and readable: " + ((Test-Path $f) -and ([bool](Get-Content $f -ErrorAction SilentlyContinue))))
  return
}
if ($Mode -eq 'history') {
  Write-Host '--- Get-MpThreatDetection'; Get-MpThreatDetection | Format-List * | Out-String | Write-Host
  Write-Host '--- Get-MpThreat'; Get-MpThreat | Format-List * | Out-String | Write-Host
  Write-Host '--- Defender operational log, detections (event 1116/1117)'
  Get-WinEvent -FilterHashtable @{ LogName = 'Microsoft-Windows-Windows Defender/Operational'; Id = 1116, 1117 } -ErrorAction SilentlyContinue | Select-Object -First 20 TimeCreated, Id, Message | Format-List | Out-String | Write-Host
  return
}
$st = Get-MpComputerStatus | Select-Object AMServiceEnabled, AntivirusEnabled, AMRunningMode, RealTimeProtectionEnabled, OnAccessProtectionEnabled, IoavProtectionEnabled, BehaviorMonitorEnabled, NISEnabled, IsTamperProtected, AntivirusSignatureVersion, AntivirusSignatureLastUpdated, AMProductVersion, AMEngineVersion
$pref = Get-MpPreference | Select-Object DisableRealtimeMonitoring, DisableScriptScanning, DisableBehaviorMonitoring, DisableIOAVProtection, DisableBlockAtFirstSeen, DisableArchiveScanning, PUAProtection, MAPSReporting, ExclusionPath, ExclusionProcess, ExclusionExtension
Write-Host "=== Defender state: $Label"
Write-Host '--- services and driver'; Get-Service WinDefend, WdNisSvc, WdFilter, Sense -ErrorAction SilentlyContinue | Format-Table Name, Status, StartType | Out-String | Write-Host
fltmc filters | Select-String -Pattern 'WdFilter' | Write-Host
foreach ($k in 'HKLM:\SOFTWARE\Policies\Microsoft\Windows Defender', 'HKLM:\SOFTWARE\Policies\Microsoft\Windows Defender\Real-Time Protection', 'HKLM:\SOFTWARE\Microsoft\Windows Defender') { if (Test-Path $k) { Write-Host "$k"; (Get-ItemProperty $k | Select-Object -ExcludeProperty PS* | Format-List | Out-String).Trim() | Write-Host } }
Write-Host '--- Get-MpComputerStatus'; $st | Format-List | Out-String | Write-Host
Write-Host '--- Get-MpPreference'; $pref | Format-List | Out-String | Write-Host
New-Item -ItemType Directory -Force out | Out-Null
@{ label = $Label; status = $st; preference = $pref } | ConvertTo-Json -Depth 4 | Set-Content "out/av-$Label.json"
