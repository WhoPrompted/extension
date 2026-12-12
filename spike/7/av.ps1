# Spike #7: Microsoft Defender state. Modes: snapshot | enable | history. Never merged.
param([Parameter(Mandatory)][ValidateSet('snapshot', 'enable', 'history')] $Mode, [string] $Label = $Mode)
$ErrorActionPreference = 'Continue'
if ($Mode -eq 'enable') {
  Write-Host '--- turning protection back on and removing the C:\ and D:\ exclusions'
  try { Set-Service WinDefend -StartupType Automatic; Start-Service WinDefend } catch { Write-Host "WinDefend: $_" }
  $on = @{ DisableRealtimeMonitoring = $false; DisableScriptScanning = $false; DisableBehaviorMonitoring = $false; DisableIOAVProtection = $false; DisableBlockAtFirstSeen = $false; DisableArchiveScanning = $false }
  foreach ($k in $on.Keys) { try { Set-MpPreference -ErrorAction Stop @{ $k = $on[$k] } } catch { Write-Host "Set-MpPreference $k : $_" } }
  try { Remove-MpPreference -ExclusionPath 'C:\', 'D:\' -ErrorAction Stop } catch { Write-Host "Remove-MpPreference: $_" }
  $atp = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows Advanced Threat Protection'
  if (Test-Path $atp) { Write-Host "ATP policy key: $((Get-ItemProperty $atp | Out-String))" }
  try { Update-MpSignature -ErrorAction Stop; Write-Host 'signatures updated' } catch { Write-Host "Update-MpSignature: $_" }
  Start-Sleep -Seconds 5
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
Write-Host '--- Get-MpComputerStatus'; $st | Format-List | Out-String | Write-Host
Write-Host '--- Get-MpPreference'; $pref | Format-List | Out-String | Write-Host
New-Item -ItemType Directory -Force out | Out-Null
@{ label = $Label; status = $st; preference = $pref } | ConvertTo-Json -Depth 4 | Set-Content "out/av-$Label.json"
