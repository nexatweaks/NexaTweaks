/*
  camyw-oscustom.js : "OS Custom" (reserve aux membres ayant le role Discord "Os Custom")
  - Appliquer : look Nexa OS + optimisations FPS / delai d'entree / fluidite (registre, services, plan d'alimentation, taches, timer).
  - Restaurer : remet EXACTEMENT l'etat d'avant (valeurs, services, plan d'alimentation, taches, fond d'ecran).
  Avant tout changement, un instantane complet est ecrit dans nexa-ui-backup.json (dossier de donnees de l'appli).
  Le script PowerShell est aussi copie a cote (nexa-os.ps1) : restauration possible meme sans l'appli :
     powershell -ExecutionPolicy Bypass -File nexa-os.ps1 -Mode restore
  >>> Roles : OS_ROLES doit contenir l'ID du role "Os Custom" (la meme liste est dans index.html : DC.osRoles).
*/
const fs = require('fs'), path = require('path'), https = require('https'), { execFile } = require('child_process');
const GUILD = '1525100418798059670';          // ID du serveur Discord Nexa Tweaks
const OS_ROLES = ['1579959264716390410', '1577837136332456051'];     // ID(s) du role "Os Custom"

const PS = String.raw`# Nexa Tweaks - OS Custom (apply / restore). ASCII only on purpose (Windows PowerShell 5.1 safe).
# Usage: powershell -ExecutionPolicy Bypass -File nexa-os.ps1 -Mode restore   (works without the app)
param(
  [string]$Mode = $env:NEXA_MODE,
  [string]$Backup = $env:NEXA_BK,
  [string]$Wall = $env:NEXA_WP
)
$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'
if (-not $Backup) { $Backup = Join-Path $PSScriptRoot 'nexa-ui-backup.json' }
if (-not $Wall)   { $Wall   = Join-Path $PSScriptRoot 'nexa-wallpaper.png' }
$script:fail = 0

$build = 0
try { $build = [int](Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion').CurrentBuildNumber } catch {}
$w11 = ($build -ge 22000)

$hasW = $true
try {
  Add-Type -Namespace Nexa -Name W -ErrorAction Stop -MemberDefinition @'
[DllImport("user32.dll", CharSet=CharSet.Unicode, EntryPoint="SystemParametersInfo")] public static extern bool Spi(int a, int b, string c, int d);
[DllImport("user32.dll", EntryPoint="SystemParametersInfo")] public static extern bool SpiMouse(int a, int b, int[] c, int d);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessageTimeout(IntPtr h, uint m, UIntPtr w, string l, uint f, uint t, out UIntPtr r);
'@
} catch { $hasW = $false }

# ---------------------------------------------------------------- registry helpers
function Get-Reg($p, $n) {
  try {
    $k = Get-Item -LiteralPath $p -ErrorAction Stop
    if ($k.GetValueNames() -notcontains $n) { return @{ e = $false; v = $null; t = '' } }
    $t = [string]$k.GetValueKind($n)
    $v = $k.GetValue($n, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    return @{ e = $true; v = $v; t = $t }
  } catch { return @{ e = $false; v = $null; t = '' } }
}
function Set-Reg($p, $n, $v, $t) {
  if (-not (Test-Path -LiteralPath $p)) { New-Item -Path $p -Force | Out-Null }
  if ($t -eq 'Binary') { $v = [byte[]]@($v) }
  New-ItemProperty -LiteralPath $p -Name $n -Value $v -PropertyType $t -Force | Out-Null
}
function Ensure-Prop($o, $n, $v) {
  if (-not $o.PSObject.Properties[$n]) { Add-Member -InputObject $o -NotePropertyName $n -NotePropertyValue $v }
}
function Read-Backup($quarantine) {
  if (-not (Test-Path -LiteralPath $Backup)) { return $null }
  try { return (Get-Content -LiteralPath $Backup -Raw -ErrorAction Stop | ConvertFrom-Json) }
  catch {
    if ($quarantine) { try { Move-Item -LiteralPath $Backup -Destination ($Backup + '.bad') -Force } catch {} }
    return $null
  }
}
function Save-Backup($o) {
  $tmp = $Backup + '.tmp'
  $o | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $tmp -Encoding UTF8
  Move-Item -LiteralPath $tmp -Destination $Backup -Force
}

# ---------------------------------------------------------------- what OS Custom changes
$CV  = 'HKCU:\Software\Microsoft\Windows\CurrentVersion'
$ADV = $CV + '\Explorer\Advanced'
$EX  = $CV + '\Explorer'
$PZ  = $CV + '\Themes\Personalize'
$SR  = $CV + '\Search'
$AC  = $CV + '\Explorer\Accent'
$CDM = $CV + '\ContentDeliveryManager'
$DW  = 'HKCU:\Software\Microsoft\Windows\DWM'
$DT  = 'HKCU:\Control Panel\Desktop'
$WM  = 'HKCU:\Control Panel\Desktop\WindowMetrics'
$MO  = 'HKCU:\Control Panel\Mouse'
$KB  = 'HKCU:\Control Panel\Keyboard'
$GB  = 'HKCU:\Software\Microsoft\GameBar'
$GC  = 'HKCU:\System\GameConfigStore'
$MM  = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Multimedia\SystemProfile'
$SM  = 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager'
$CM  = 'HKCU:\Software\Classes\CLSID\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}'

$REG = New-Object System.Collections.ArrayList
function Add-Entry($p, $n, $t, $v, [bool]$only11 = $false) { [void]$REG.Add(@{ p = $p; n = $n; t = $t; v = $v; w = $only11 }) }

# --- look (Nexa OS) ---
Add-Entry $PZ 'AppsUseLightTheme' 'DWord' 0
Add-Entry $PZ 'SystemUsesLightTheme' 'DWord' 0
Add-Entry $PZ 'EnableTransparency' 'DWord' 0
Add-Entry $PZ 'ColorPrevalence' 'DWord' 1
Add-Entry $DW 'ColorPrevalence' 'DWord' 0
Add-Entry $DW 'AccentColor' 'DWord' (-1)
Add-Entry $DW 'ColorizationColor' 'DWord' (-1)
Add-Entry $DW 'EnableAeroPeek' 'DWord' 0
Add-Entry $DT 'AutoColorization' 'DWord' 0
Add-Entry $AC 'AccentColorMenu' 'DWord' (-16777216)
Add-Entry $AC 'StartColorMenu' 'DWord' (-16777216)
Add-Entry $AC 'AccentPalette' 'Binary' ([byte[]]((255,255,255,255) * 4 + (0,0,0,255) * 4))
Add-Entry $DT 'WallpaperStyle' 'String' '10'
Add-Entry $DT 'TileWallpaper' 'String' '0'
Add-Entry $DT 'FontSmoothing' 'String' '2'
Add-Entry $DT 'DragFullWindows' 'String' '1'
Add-Entry $ADV 'TaskbarAl' 'DWord' 0 $true
Add-Entry $ADV 'TaskbarDa' 'DWord' 0 $true
Add-Entry $ADV 'TaskbarMn' 'DWord' 0 $true
Add-Entry $ADV 'Start_AccountNotifications' 'DWord' 0 $true
Add-Entry ($CV + '\Start') 'RightCompanionToggledOpen' 'DWord' 0 $true
Add-Entry $ADV 'ShowTaskViewButton' 'DWord' 0
Add-Entry $ADV 'ShowCopilotButton' 'DWord' 0
Add-Entry $ADV 'Start_TrackDocs' 'DWord' 0
Add-Entry $ADV 'Start_TrackProgs' 'DWord' 0
Add-Entry $ADV 'Start_IrisRecommendations' 'DWord' 0
Add-Entry $ADV 'ShowSyncProviderNotifications' 'DWord' 0
Add-Entry $ADV 'HideFileExt' 'DWord' 0
Add-Entry $ADV 'LaunchTo' 'DWord' 1
Add-Entry $ADV 'UseCompactMode' 'DWord' 1
Add-Entry $ADV 'ShowSecondsInSystemClock' 'DWord' 0
Add-Entry $ADV 'DisallowShaking' 'DWord' 1
Add-Entry $ADV 'ListviewAlphaSelect' 'DWord' 1
Add-Entry $SR 'SearchboxTaskbarMode' 'DWord' 0
Add-Entry $EX 'ShowRecent' 'DWord' 0
Add-Entry $EX 'ShowFrequent' 'DWord' 0
Add-Entry ($EX + '\Serialize') 'StartupDelayInMSec' 'DWord' 0
Add-Entry 'HKCU:\Software\Policies\Microsoft\Windows\Explorer' 'DisableSearchBoxSuggestions' 'DWord' 1
Add-Entry 'HKLM:\SOFTWARE\Policies\Microsoft\Dsh' 'AllowNewsAndInterests' 'DWord' 0

# --- instant UI (less delay) ---
Add-Entry $ADV 'TaskbarAnimations' 'DWord' 0
Add-Entry $WM 'MinAnimate' 'String' '0'
Add-Entry $DT 'MenuShowDelay' 'String' '0'
Add-Entry $DT 'WaitToKillAppTimeout' 'String' '2000'
Add-Entry $DT 'HungAppTimeout' 'String' '2000'
Add-Entry 'HKLM:\SYSTEM\CurrentControlSet\Control' 'WaitToKillServiceTimeout' 'String' '2000'

# --- CPU scheduling / multimedia (FPS + frame pacing) ---
Add-Entry 'HKLM:\SYSTEM\CurrentControlSet\Control\PriorityControl' 'Win32PrioritySeparation' 'DWord' 38
Add-Entry $MM 'SystemResponsiveness' 'DWord' 10
Add-Entry $MM 'NetworkThrottlingIndex' 'DWord' (-1)
Add-Entry ($MM + '\Tasks\Games') 'GPU Priority' 'DWord' 8
Add-Entry ($MM + '\Tasks\Games') 'Priority' 'DWord' 6
Add-Entry ($MM + '\Tasks\Games') 'Scheduling Category' 'String' 'High'
Add-Entry ($MM + '\Tasks\Games') 'SFIO Priority' 'String' 'High'
Add-Entry ($MM + '\Tasks\Games') 'Background Only' 'String' 'False'
Add-Entry ($MM + '\Tasks\Games') 'Latency Sensitive' 'String' 'True'
Add-Entry ($SM + '\kernel') 'GlobalTimerResolutionRequests' 'DWord' 1
$ramGB = 0
try { $ramGB = [math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1GB) } catch {}
if ($ramGB -ge 16) { Add-Entry ($SM + '\Memory Management') 'DisablePagingExecutive' 'DWord' 1 }

# --- game capture off, game mode on, fullscreen without overlay layer ---
Add-Entry $GC 'GameDVR_Enabled' 'DWord' 0
Add-Entry $GC 'GameDVR_FSEBehaviorMode' 'DWord' 2
Add-Entry $GC 'GameDVR_HonorUserFSEBehaviorMode' 'DWord' 1
Add-Entry $GC 'GameDVR_DXGIHonorFSEWindowsCompatible' 'DWord' 1
Add-Entry $GC 'GameDVR_EFSEFeatureFlags' 'DWord' 0
Add-Entry ($CV + '\GameDVR') 'AppCaptureEnabled' 'DWord' 0
Add-Entry 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\GameDVR' 'AllowGameDVR' 'DWord' 0
Add-Entry $GB 'AutoGameModeEnabled' 'DWord' 1
Add-Entry $GB 'AllowAutoGameMode' 'DWord' 1
Add-Entry $GB 'UseNexusForGameBarEnabled' 'DWord' 0
Add-Entry $GB 'ShowStartupPanel' 'DWord' 0

# optimisations for windowed / borderless games (keeps the user's other graphics flags)
$dxp = 'HKCU:\Software\Microsoft\DirectX\UserGpuPreferences'
$dxCur = (Get-Reg $dxp 'DirectXUserGlobalSettings').v
$dxParts = @()
if ($dxCur) { $dxParts = @(([string]$dxCur).Split(';') | Where-Object { $_ -and $_ -notmatch '^SwapEffectUpgradeEnable=' }) }
$dxParts += 'SwapEffectUpgradeEnable=1'
Add-Entry $dxp 'DirectXUserGlobalSettings' 'String' (($dxParts -join ';') + ';')

# --- input latency ---
Add-Entry $MO 'MouseSpeed' 'String' '0'
Add-Entry $MO 'MouseThreshold1' 'String' '0'
Add-Entry $MO 'MouseThreshold2' 'String' '0'
Add-Entry $KB 'KeyboardDelay' 'String' '0'
Add-Entry $KB 'KeyboardSpeed' 'String' '31'
Add-Entry 'HKCU:\Control Panel\Accessibility\StickyKeys' 'Flags' 'String' '506'
Add-Entry 'HKCU:\Control Panel\Accessibility\Keyboard Response' 'Flags' 'String' '122'
Add-Entry 'HKCU:\Control Panel\Accessibility\ToggleKeys' 'Flags' 'String' '58'

# --- background load (more stable FPS) ---
Add-Entry ($CV + '\BackgroundAccessApplications') 'GlobalUserDisabled' 'DWord' 1
Add-Entry $SR 'BackgroundAppGlobalToggle' 'DWord' 0
Add-Entry 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\DataCollection' 'AllowTelemetry' 'DWord' 0
Add-Entry ($CV + '\AdvertisingInfo') 'Enabled' 'DWord' 0
foreach ($c in 'SilentInstalledAppsEnabled','SystemPaneSuggestionsEnabled','SoftLandingEnabled','SubscribedContent-338388Enabled','SubscribedContent-338389Enabled','SubscribedContent-310093Enabled','SubscribedContent-338393Enabled','SubscribedContent-353694Enabled','SubscribedContent-353696Enabled') {
  Add-Entry $CDM $c 'DWord' 0
}

# --- network latency (applies to new connections) ---
try {
  $ifs = 'HKLM:\SYSTEM\CurrentControlSet\Services\Tcpip\Parameters\Interfaces'
  foreach ($k in @(Get-ChildItem -LiteralPath $ifs -ErrorAction Stop)) {
    $pr = Get-ItemProperty -LiteralPath $k.PSPath -ErrorAction SilentlyContinue
    if ($pr -and ($pr.DhcpIPAddress -or $pr.IPAddress)) {
      Add-Entry ($ifs + '\' + $k.PSChildName) 'TcpAckFrequency' 'DWord' 1
      Add-Entry ($ifs + '\' + $k.PSChildName) 'TCPNoDelay' 'DWord' 1
    }
  }
} catch {}

# services: name, target start type (ssd = only when Windows is on an SSD)
$SVC = @(
  @('DiagTrack', 'disabled'),
  @('dmwappushservice', 'disabled'),
  @('diagnosticshub.standardcollector.service', 'disabled'),
  @('SysMain', 'ssd'),
  @('MapsBroker', 'demand'),
  @('DoSvc', 'demand'),
  @('WerSvc', 'disabled'),
  @('lfsvc', 'disabled'),
  @('RetailDemo', 'disabled')
)
# telemetry tasks only
$TASKS = @(
  @('\Microsoft\Windows\Application Experience\', 'Microsoft Compatibility Appraiser'),
  @('\Microsoft\Windows\Application Experience\', 'ProgramDataUpdater'),
  @('\Microsoft\Windows\Customer Experience Improvement Program\', 'Consolidator'),
  @('\Microsoft\Windows\Customer Experience Improvement Program\', 'UsbCeip'),
  @('\Microsoft\Windows\Customer Experience Improvement Program\', 'KernelCeipTask'),
  @('\Microsoft\Windows\Feedback\Siuf\', 'DmClient'),
  @('\Microsoft\Windows\Feedback\Siuf\', 'DmClientOnScenarioDownload'),
  @('\Microsoft\Windows\Windows Error Reporting\', 'QueueReporting'),
  @('\Microsoft\Windows\Autochk\', 'Proxy'),
  @('\Microsoft\Windows\DiskDiagnostic\', 'Microsoft-Windows-DiskDiagnosticDataCollector')
)
# power plan values: subgroup, setting, value
$PWR = @(
  @('54533251-82be-4824-96c1-47b60b740d00', '893dee8e-2bef-41e0-89c6-b55d0929964c', 100),
  @('54533251-82be-4824-96c1-47b60b740d00', 'bc5038f7-23e0-4960-96da-33abaf5935ec', 100),
  @('54533251-82be-4824-96c1-47b60b740d00', '0cc5b647-c1df-4637-891a-dec35c318583', 100),
  @('54533251-82be-4824-96c1-47b60b740d00', 'be337238-0d82-4146-a960-4f3749d470c7', 2),
  @('0012ee47-9041-4b5d-9b77-535fba8b1442', '6738e2c4-e8a5-4a42-b16a-e040e769756e', 0),
  @('2a737441-1930-4402-8d77-b2bebba308a3', '48e6b7a6-50f5-4782-a5d4-53bb8f07e226', 0),
  @('501a4d13-42af-4429-9fd1-a8218c268e20', 'ee12f906-d277-404b-b6da-e5fa1a576df5', 0),
  @('19cbb8fa-5279-450e-9fac-8a3d5fedd0c1', '12bbebe6-58d6-4636-95bb-3217ef867c1a', 0),
  @('54533251-82be-4824-96c1-47b60b740d00', '36687f9e-e3a5-4dbf-b1dc-15eb381c6863', 0),
  @('54533251-82be-4824-96c1-47b60b740d00', '45bcc044-d885-43e2-8605-ee0ec6e96b59', 100)
)
$GUIDRX = '[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}'

function Test-SystemSSD {
  try {
    $dl = ([string]$env:SystemDrive).TrimEnd(':')
    $part = Get-Partition -DriveLetter $dl -ErrorAction Stop
    $disk = Get-PhysicalDisk -ErrorAction Stop | Where-Object { $_.DeviceId -eq [string]$part.DiskNumber } | Select-Object -First 1
    return [bool]($disk -and $disk.MediaType -eq 'SSD')
  } catch { return $false }
}
function Test-Laptop {
  # chassis type first (works for every motherboard brand); battery only when the chassis is "unknown"
  $portable = @(8, 9, 10, 11, 12, 14, 18, 21, 30, 31, 32)
  try {
    $ch = @((Get-CimInstance Win32_SystemEnclosure -ErrorAction Stop).ChassisTypes | Where-Object { $null -ne $_ } | ForEach-Object { [int]$_ })
    if ($ch | Where-Object { $portable -contains $_ }) { return $true }
    if ($ch.Count -gt 0 -and -not ($ch -contains 1 -or $ch -contains 2)) { return $false }
  } catch {}
  try { return [bool](Get-CimInstance Win32_Battery -ErrorAction Stop) } catch { return $false }
}
function Test-VM {
  try { return [bool]((Get-CimInstance Win32_ComputerSystem -ErrorAction Stop).Model -match 'Virtual|VMware|KVM|QEMU|HVM|Parallels') } catch { return $false }
}
function Get-ActiveScheme {
  $o = (powercfg /getactivescheme 2>$null) -join ' '
  if ($o -match "($GUIDRX)") { return $Matches[1] }
  return $null
}
function Test-Scheme($g) {
  if (-not $g) { return $false }
  $o = (powercfg /list 2>$null) -join ' '
  return ($o -match [regex]::Escape($g))
}
function Sync-Input {
  if (-not $hasW) { return }
  try {
    $m = Get-ItemProperty -LiteralPath $MO -ErrorAction Stop
    if ($null -ne $m.MouseThreshold1 -and $null -ne $m.MouseThreshold2 -and $null -ne $m.MouseSpeed) {
      $arr = [int[]]@([int]$m.MouseThreshold1, [int]$m.MouseThreshold2, [int]$m.MouseSpeed)
      [Nexa.W]::SpiMouse(4, 0, $arr, 3) | Out-Null
    }
  } catch {}
  try {
    $k = Get-ItemProperty -LiteralPath $KB -ErrorAction Stop
    if ($null -ne $k.KeyboardSpeed) { [Nexa.W]::Spi(11, [int]$k.KeyboardSpeed, $null, 3) | Out-Null }
    if ($null -ne $k.KeyboardDelay) { [Nexa.W]::Spi(23, [int]$k.KeyboardDelay, $null, 3) | Out-Null }
  } catch {}
}

# ---------------------------------------------------------------- graphics card (NVIDIA / AMD only)
# No dedicated card (Intel graphics, AMD APU graphics, virtual adapter) = nothing is applied for the GPU.
function Test-IntegratedGpu($n) {
  if ($n -match '\bRX\b|Radeon Pro|Radeon VII|Frontier|\bPro W') { return $false }
  return [bool]($n -match 'Radeon(\(TM\))? (Vega \d+ )?Graphics|Radeon(\(TM\))? Vega \d+|Radeon (6|7|8)\d0M')
}
function Get-GpuVendor {
  try {
    $v = @(Get-CimInstance Win32_VideoController -ErrorAction Stop | Where-Object { $_.Name -and ([string]$_.Name) -notmatch 'Basic Display|Basic Render|Remote|Virtual|Hyper-V|Parsec|Citrix|DisplayLink|Mirage|Meta ' })
  } catch { return 'none' }
  foreach ($g in $v) { if (([string]$g.Name + ' ' + [string]$g.AdapterCompatibility) -match 'NVIDIA') { return 'nvidia' } }
  foreach ($g in $v) {
    $t = [string]$g.Name + ' ' + [string]$g.AdapterCompatibility
    if (($t -match 'AMD|Radeon|Advanced Micro Devices') -and -not (Test-IntegratedGpu ([string]$g.Name))) { return 'amd' }
  }
  return 'none'
}
function Get-GpuKeys($rx, [bool]$skipIgpu = $false) {
  $base = 'HKLM:\SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}'
  $out = @()
  try {
    foreach ($k in @(Get-ChildItem -LiteralPath $base -ErrorAction Stop)) {
      if ($k.PSChildName -notmatch '^\d{4}$') { continue }
      $pr = Get-ItemProperty -LiteralPath ($base + '\' + $k.PSChildName) -ErrorAction SilentlyContinue
      if (-not $pr) { continue }
      $d = [string]$pr.DriverDesc
      if (($d + ' ' + [string]$pr.ProviderName) -notmatch $rx) { continue }
      if ($skipIgpu -and (Test-IntegratedGpu $d)) { continue }
      $out += ($base + '\' + $k.PSChildName)
    }
  } catch {}
  return $out
}
$script:gpu = Get-GpuVendor
if ($script:gpu -ne 'none') {
  $gpuLap = Test-Laptop
  if ($script:gpu -eq 'nvidia') {
    # desktop: GPU kept at its top performance state (a laptop keeps its own power management)
    if (-not $gpuLap) {
      foreach ($kp in @(Get-GpuKeys 'NVIDIA')) {
        Add-Entry $kp 'DisableDynamicPstate' 'DWord' 1
        Add-Entry $kp 'PowerMizerEnable' 'DWord' 1
        Add-Entry $kp 'PowerMizerLevel' 'DWord' 1
        Add-Entry $kp 'PowerMizerLevelAC' 'DWord' 1
        Add-Entry $kp 'PerfLevelSrc' 'DWord' 8738
      }
    }
    $SVC += ,@('NvTelemetryContainer', 'disabled')
  }
  elseif ($script:gpu -eq 'amd') {
    if (-not $gpuLap) {
      foreach ($kp in @(Get-GpuKeys 'AMD|Radeon|Advanced Micro Devices' $true)) {
        Add-Entry $kp 'EnableUlps' 'DWord' 0
        Add-Entry $kp 'EnableUlps_NA' 'String' '0'
        Add-Entry $kp 'PP_SclkDeepSleepDisable' 'DWord' 1
        Add-Entry $kp 'DisableDrmdmaPowerGating' 'DWord' 1
      }
    }
  }
}

# --- extra RAM / scheduling (all restorable through the same snapshot) ---
# Edge keeps running in the background and preloads at boot: frees RAM (Edge may then show a "managed" banner)
Add-Entry 'HKCU:\Software\Policies\Microsoft\Edge' 'StartupBoostEnabled' 'DWord' 0
Add-Entry 'HKCU:\Software\Policies\Microsoft\Edge' 'BackgroundModeEnabled' 'DWord' 0
# desktop only: Windows must not throttle the CPU for apps it thinks are in the background (a laptop keeps it for battery life)
if (-not (Test-Laptop)) { Add-Entry 'HKLM:\SYSTEM\CurrentControlSet\Control\Power\PowerThrottling' 'PowerThrottlingOff' 'DWord' 1 }

# ================================================================ APPLY
if ($Mode -eq 'apply') {
  $first = $false
  $bk = Read-Backup $true
  if (-not $bk) {
    $first = $true
    $bk = [pscustomobject]@{
      version = 2; preset = 'custom'; classic = (Test-Path -LiteralPath $CM)
      wall = (Get-Reg $DT 'WallPaper').v; wallSet = $true
      items = @(); services = @(); tasks = @(); power = $null; bcd = $null
    }
  } else {
    Ensure-Prop $bk 'services' @()
    Ensure-Prop $bk 'tasks' @()
    Ensure-Prop $bk 'power' $null
    Ensure-Prop $bk 'bcd' $null
    Ensure-Prop $bk 'version' 2
    $bk.version = 2; $bk.preset = 'custom'
    Ensure-Prop $bk 'wallSet' $true
    $bk.wallSet = $true
  }

  # 1) snapshot of everything we are about to touch (written to disk BEFORE any change)
  $have = @{}
  foreach ($i in @($bk.items)) { $have[($i.p + '|' + $i.n)] = $true }
  $add = @()
  foreach ($e in $REG) {
    if ($e.w -and -not $w11) { continue }
    if (-not $have.ContainsKey($e.p + '|' + $e.n)) {
      $s = Get-Reg $e.p $e.n
      $tp = $e.t; if ($s.e) { $tp = $s.t }
      $add += @{ p = $e.p; n = $e.n; t = $tp; v = $s.v }
    }
  }
  if ($add.Count) { $bk.items = @($bk.items) + $add }

  $haveS = @{}
  foreach ($s in @($bk.services)) { $haveS[[string]$s.name] = $true }
  $addS = @()
  foreach ($s in $SVC) {
    $n = $s[0]
    if ($haveS.ContainsKey($n)) { continue }
    $k = Get-ItemProperty -LiteralPath ('HKLM:\SYSTEM\CurrentControlSet\Services\' + $n) -ErrorAction SilentlyContinue
    if (-not $k) { continue }
    $run = $false
    try { $run = ((Get-Service -Name $n -ErrorAction Stop).Status -eq 'Running') } catch {}
    $dl = 0; if ($null -ne $k.DelayedAutostart) { $dl = [int]$k.DelayedAutostart }
    $addS += @{ name = $n; start = [int]$k.Start; delayed = $dl; running = $run }
  }
  if ($addS.Count) { $bk.services = @($bk.services) + $addS }

  $haveT = @{}
  foreach ($t in @($bk.tasks)) { $haveT[($t.path + $t.name)] = $true }
  $addT = @()
  foreach ($t in $TASKS) {
    if ($haveT.ContainsKey($t[0] + $t[1])) { continue }
    $o = Get-ScheduledTask -TaskPath $t[0] -TaskName $t[1] -ErrorAction SilentlyContinue
    if (-not $o) { continue }
    $addT += @{ path = $t[0]; name = $t[1]; enabled = ($o.State -ne 'Disabled') }
  }
  if ($addT.Count) { $bk.tasks = @($bk.tasks) + $addT }

  Ensure-Prop $bk 'gpu' ''
  $bk.gpu = [string]$script:gpu
  $isLaptop = Test-Laptop
  $isVM = Test-VM
  if (-not $bk.power) {
    $cur = Get-ActiveScheme
    if ($cur) { $bk.power = @{ orig = $cur; ours = $null } }
  }
  if (-not $bk.bcd) {
    $dynOn = $false
    try { $dynOn = (((bcdedit /enum '{current}' 2>$null) -join ' ') -match 'disabledynamictick') } catch {}
    $bk.bcd = @{ dyn = $false; present = $dynOn }
  }
  Ensure-Prop $bk 'mm' $null
  if (-not $bk.mm) {
    $mc = $null
    try { $mc = [bool](Get-MMAgent -ErrorAction Stop).MemoryCompression } catch {}
    if ($null -ne $mc) { $bk.mm = @{ comp = $mc; done = $false } }
  }
  Save-Backup $bk

  # 2) safety net: a Windows restore point (only if System Protection is already on; never blocks)
  if ($first) {
    try {
      $j = Start-Job -ScriptBlock { Checkpoint-Computer -Description 'Nexa Tweaks - before OS Custom' -RestorePointType MODIFY_SETTINGS -WarningAction SilentlyContinue -ErrorAction Stop }
      if (-not (Wait-Job $j -Timeout 60)) { Stop-Job $j }
      Remove-Job $j -Force -ErrorAction SilentlyContinue
    } catch {}
  }

  # 3) registry
  foreach ($e in $REG) {
    if ($e.w -and -not $w11) { continue }
    try { Set-Reg $e.p $e.n $e.v $e.t } catch { $script:fail++ }
  }
  if ($w11) { try { New-Item -Path ($CM + '\InprocServer32') -Force -Value '' | Out-Null } catch { $script:fail++ } }

  # 4) services + tasks
  foreach ($s in $SVC) {
    $n = $s[0]; $m = $s[1]
    if ($m -eq 'ssd') { if (Test-SystemSSD) { $m = 'disabled' } else { continue } }
    $k = Get-ItemProperty -LiteralPath ('HKLM:\SYSTEM\CurrentControlSet\Services\' + $n) -ErrorAction SilentlyContinue
    if (-not $k) { continue }
    & sc.exe config $n start= $m | Out-Null
    if ($m -eq 'disabled') { Stop-Service -Name $n -Force -ErrorAction SilentlyContinue }
  }
  foreach ($t in @($bk.tasks)) {
    if ($t.enabled) { try { Disable-ScheduledTask -TaskPath $t.path -TaskName $t.name -ErrorAction Stop | Out-Null } catch {} }
  }

  # 5) power plan: a COPY of the current plan is tuned, the original plan is never edited
  try {
    $ours = $null
    if ($bk.power -and $bk.power.ours -and (Test-Scheme $bk.power.ours)) { $ours = [string]$bk.power.ours }
    if (-not $ours -and $bk.power) {
      $d = (powercfg /duplicatescheme ([string]$bk.power.orig) 2>$null) -join ' '
      if ($d -match "($GUIDRX)") { $ours = $Matches[1]; powercfg /changename $ours 'Nexa OS Performance' 'Nexa Tweaks - OS Custom' | Out-Null }
    }
    if ($ours) {
      foreach ($p in $PWR) {
        powercfg /setacvalueindex $ours $p[0] $p[1] $p[2] 2>$null | Out-Null
        if (-not $isLaptop) { powercfg /setdcvalueindex $ours $p[0] $p[1] $p[2] 2>$null | Out-Null }
      }
      powercfg /setactive $ours | Out-Null
      if ($LASTEXITCODE -eq 0) { $bk.power = @{ orig = [string]$bk.power.orig; ours = $ours }; Save-Backup $bk }
    }
  } catch {}

  # 6) timer (desktop PCs only, only when the user never set it themselves)
  if (-not $isLaptop -and -not $isVM -and $bk.bcd -and -not $bk.bcd.present -and -not $bk.bcd.dyn) {
    try {
      bcdedit /set disabledynamictick yes 2>$null | Out-Null
      if ($LASTEXITCODE -eq 0) { $bk.bcd = @{ dyn = $true; present = $false }; Save-Backup $bk }
    } catch {}
  }

  # 6b) memory compression off (only with 16 GB+ of RAM, only if it was on; Restore turns it back on)
  if ($ramGB -ge 16 -and $bk.mm -and $bk.mm.comp -and -not $bk.mm.done) {
    try {
      Disable-MMAgent -MemoryCompression -ErrorAction Stop
      $bk.mm = @{ comp = $true; done = $true }
      Save-Backup $bk
    } catch {}
  }

  # 7) wallpaper + live refresh
  if ($hasW -and $Wall -and (Test-Path -LiteralPath $Wall)) { try { [Nexa.W]::Spi(20, 0, $Wall, 3) | Out-Null } catch { $script:fail++ } }
  Sync-Input
}

# ================================================================ RESTORE
elseif ($Mode -eq 'restore') {
  $bk = Read-Backup $false
  if ($bk) {
    $ws = $true
    if ($bk.PSObject.Properties['wallSet']) { $ws = [bool]$bk.wallSet }

    foreach ($i in @($bk.items)) {
      if (-not $ws -and $i.p -eq $DT -and ($i.n -eq 'WallpaperStyle' -or $i.n -eq 'TileWallpaper')) { continue }
      try {
        if ($null -eq $i.v) { Remove-ItemProperty -LiteralPath $i.p -Name $i.n -ErrorAction SilentlyContinue }
        else { Set-Reg $i.p $i.n $i.v $i.t }
      } catch { $script:fail++ }
    }
    if (-not $bk.classic) { Remove-Item -LiteralPath $CM -Recurse -Force -ErrorAction SilentlyContinue }

    if ($bk.PSObject.Properties['services']) {
      foreach ($s in @($bk.services)) {
        if (-not $s -or -not $s.name) { continue }
        $m = $null
        switch ([int]$s.start) {
          2 { if ([int]$s.delayed -eq 1) { $m = 'delayed-auto' } else { $m = 'auto' } }
          3 { $m = 'demand' }
          4 { $m = 'disabled' }
        }
        if ($m) { & sc.exe config $s.name start= $m | Out-Null }
        if ($s.running) { try { Start-Service -Name $s.name -ErrorAction Stop } catch {} }
      }
    }
    if ($bk.PSObject.Properties['tasks']) {
      foreach ($t in @($bk.tasks)) {
        if ($t -and $t.enabled) { try { Enable-ScheduledTask -TaskPath $t.path -TaskName $t.name -ErrorAction Stop | Out-Null } catch {} }
      }
    }
    if ($bk.PSObject.Properties['power'] -and $bk.power) {
      try {
        $o = [string]$bk.power.orig
        if (-not (Test-Scheme $o)) { $o = '381b4222-f694-41f0-9685-ff5bb260df2e' }
        powercfg /setactive $o | Out-Null
        if ($bk.power.ours -and ([string]$bk.power.ours -ne $o)) { powercfg /delete ([string]$bk.power.ours) | Out-Null }
      } catch { $script:fail++ }
    }
    if ($bk.PSObject.Properties['mm'] -and $bk.mm -and $bk.mm.done) {
      try { Enable-MMAgent -MemoryCompression -ErrorAction Stop } catch { $script:fail++ }
    }
    if ($bk.PSObject.Properties['bcd'] -and $bk.bcd -and $bk.bcd.dyn) {
      try { bcdedit /deletevalue disabledynamictick 2>$null | Out-Null } catch {}
    }

    if ($ws -and $hasW) { try { [Nexa.W]::Spi(20, 0, [string]$bk.wall, 3) | Out-Null } catch { $script:fail++ } }
    Sync-Input
    if ($script:fail -eq 0) { Remove-Item -LiteralPath $Backup -Force -ErrorAction SilentlyContinue }
  }
}

# ================================================================ refresh shell
$r = [UIntPtr]::Zero
if ($hasW) { try { [Nexa.W]::SendMessageTimeout([IntPtr]0xffff, 0x1A, [UIntPtr]::Zero, 'ImmersiveColorSet', 2, 3000, [ref]$r) | Out-Null } catch {} }
try {
  Stop-Process -Name explorer -Force -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 1500
  if (-not (Get-Process -Name explorer -ErrorAction SilentlyContinue)) { Start-Process explorer.exe }
} catch {}
Write-Output ('{"ok":true,"failed":' + $script:fail + ',"gpu":"' + $script:gpu + '"}')
`;

module.exports = (ipcMain, ctx) => {
  const { app, log } = ctx;
  const dir = () => app.getPath('userData');
  const BK = () => path.join(dir(), 'nexa-ui-backup.json');
  const WP = () => path.join(dir(), 'nexa-wallpaper.png');
  const PSF = () => path.join(dir(), 'nexa-os.ps1');
  let busy = false;
  let nv = null; try { nv = require('./camyw-nvidia'); } catch (e) { log('oscustom nvidia: ' + e); }

  // Verifie aupres de Discord (pas seulement dans la page) que la personne a bien le role.
  // Retour : true (a le role) | false (n'a pas le role) | 'expired' (session Discord expiree) | null (Discord injoignable).
  const RC = () => path.join(dir(), 'nexa-os-role.json');
  const tkKey = t => String(t).slice(-16);
  const cacheGet = t => { try { const j = JSON.parse(fs.readFileSync(RC(), 'utf8')); return j && j.k === tkKey(t) && Date.now() - j.at < 864e5; } catch (e) { return false; } };
  const cacheSet = (t, v) => { try { if (v) fs.writeFileSync(RC(), JSON.stringify({ k: tkKey(t), at: Date.now() })); else fs.unlinkSync(RC()); } catch (e) {} };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const askRole = token => new Promise(res => {
    const req = https.get({ hostname: 'discord.com', path: '/api/v10/users/@me/guilds/' + GUILD + '/member', headers: { Authorization: 'Bearer ' + token, 'User-Agent': 'NexaTweaks (app, 1.0)' }, timeout: 10000 }, r => {
      let b = ''; r.on('data', c => b += c);
      r.on('end', () => {
        let j = null; try { j = JSON.parse(b); } catch (e) {}
        if (r.statusCode === 200 && j && Array.isArray(j.roles)) return res({ v: j.roles.some(id => OS_ROLES.includes(id)) });
        if (r.statusCode === 401) return res({ v: 'expired' });
        if (r.statusCode === 403 || r.statusCode === 404) return res({ v: false });
        res({ v: null, wait: r.statusCode === 429 ? Math.min(8, Math.ceil(Number(j && j.retry_after) || 2)) : 0 });
      });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => res({ v: null, wait: 0 }));
  });
  const hasRole = async token => {
    if (typeof token !== 'string' || token.length < 10 || token.length > 300) return 'expired';
    let r = { v: null };
    for (let i = 0; i < 3; i++) {
      r = await askRole(token);
      if (r.v !== null) break;
      if (i < 2) await sleep((r.wait || 1.5 * (i + 1)) * 1000);
    }
    if (r.v === true) cacheSet(token, true);
    else if (r.v === false) cacheSet(token, false);
    else if (r.v === null && cacheGet(token)) return true; // Discord ne repond pas : on garde la derniere verification valide (24 h max)
    return r.v;
  };

  const run = (mode, ms) => new Promise(res => {
    try { fs.mkdirSync(dir(), { recursive: true }); fs.writeFileSync(PSF(), '\uFEFF' + PS); } catch (e) { log('oscustom write: ' + e); return res({ ok: false, error: 'Could not prepare the change' }); }
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', PSF()], { windowsHide: true, timeout: ms, maxBuffer: 8e6, env: Object.assign({}, process.env, { NEXA_MODE: mode, NEXA_BK: BK(), NEXA_WP: WP() }) }, (e, o, r) => {
      const m = String(o || '').match(/\{"ok":true,"failed":(\d+)(?:,"gpu":"(\w*)")?\}/);
      if (m) return res({ ok: true, failed: +m[1], gpu: m[2] || 'none', reboot: true });
      const t = String(r || (e && e.message) || '').trim().slice(0, 200);
      log('oscustom ' + mode + ': ' + t);
      res({ ok: false, error: /denied|access|accès/i.test(t) ? 'Windows refused the change: run Nexa Tweaks as administrator' : (e && e.killed ? 'It took too long, nothing was lost: press Restore to go back' : 'Could not change Windows') });
    });
  });

  ipcMain.handle('nexaui:status', () => {
    try { const j = JSON.parse(fs.readFileSync(BK(), 'utf8').replace(/^\uFEFF/, '')); return { active: true, preset: j.preset || 'custom', perf: (j.version || 1) >= 2 }; }
    catch (e) { return { active: false, preset: '', perf: false }; }
  });

  ipcMain.handle('nexaui:apply', async (e, preset, token) => {
    if (process.platform !== 'win32') return { ok: false, error: 'Windows only' };
    if (busy) return { ok: false, error: 'Another change is running' };
    busy = true;
    try {
      const ok = await hasRole(token);
      if (ok === 'expired') return { ok: false, error: 'Your Discord session expired: sign out, then sign in with Discord again' };
      if (ok === null) return { ok: false, error: 'Discord is not answering right now (network or rate limit): wait a few seconds and press Apply again' };
      if (!ok) return { ok: false, error: 'OS Custom is reserved to members with the Os Custom role' };
      try { fs.writeFileSync(WP(), Buffer.from(ctx.wall(), 'base64')); } catch (err) { log('oscustom wp: ' + err); return { ok: false, error: 'Could not write the wallpaper' }; }
      const r = await run('apply', 240000);
      // NVIDIA : profil global du pilote en "performances maximales" (jamais sans carte NVIDIA)
      if (r.ok && r.gpu === 'nvidia' && nv && nv.maxPerf) { try { r.nv = await nv.maxPerf(); } catch (err) { r.nv = { ok: false, error: String(err && err.message || err) }; } }
      return r;
    } finally { busy = false; }
  });

  // Restaurer ne demande JAMAIS le role : meme si on le perd, on doit pouvoir revenir a son Windows.
  ipcMain.handle('nexaui:restore', async () => {
    if (process.platform !== 'win32') return { ok: false, error: 'Windows only' };
    if (busy) return { ok: false, error: 'Another change is running' };
    busy = true;
    try {
      let g = ''; try { g = JSON.parse(fs.readFileSync(BK(), 'utf8').replace(/^\uFEFF/, '')).gpu || ''; } catch (err) {}
      const r = await run('restore', 180000);
      if (r.ok && g === 'nvidia' && nv && nv.resetGlobal) { try { r.nv = await nv.resetGlobal(); } catch (err) {} }
      return r;
    } finally { busy = false; }
  });
};
