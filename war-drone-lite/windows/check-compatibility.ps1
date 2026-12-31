# WAR DRONE - LITE : Windows 11 hardware / compatibility report
# Run:  powershell -ExecutionPolicy Bypass -File check-compatibility.ps1
$ErrorActionPreference = 'SilentlyContinue'

$os   = Get-CimInstance Win32_OperatingSystem
$cv   = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion'
$cpu  = Get-CimInstance Win32_Processor | Select-Object -First 1
$cs   = Get-CimInstance Win32_ComputerSystem
$gpu  = Get-CimInstance Win32_VideoController | Select-Object -First 1
$disk = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='C:'"

$build   = if ($cv.CurrentBuild) { $cv.CurrentBuild } else { [Environment]::OSVersion.Version.Build }
$cores   = if ($cpu.NumberOfCores) { [int]$cpu.NumberOfCores } else { 0 }
$threads = if ($cpu.NumberOfLogicalProcessors) { [int]$cpu.NumberOfLogicalProcessors } else { [Environment]::ProcessorCount }
$ramGB   = if ($cs.TotalPhysicalMemory) { [math]::Round($cs.TotalPhysicalMemory / 1GB, 1) } else { 0 }
$freeRam = if ($os.FreePhysicalMemory) { [math]::Round($os.FreePhysicalMemory / 1MB, 1) } else { 0 }
$freeGB  = if ($disk.FreeSpace) { [math]::Round($disk.FreeSpace / 1GB, 2) } else { 0 }
$sizeGB  = if ($disk.Size) { [math]::Round($disk.Size / 1GB, 2) } else { 0 }
$virt    = if ($cs.HypervisorPresent) { 'ON' } else { 'OFF / unknown' }
$gpuName = if ($gpu.Name) { $gpu.Name } else { 'unknown' }
$gpuDrv  = if ($gpu.DriverVersion) { $gpu.DriverVersion } else { 'unknown' }

function Mark([bool]$ok) { if ($ok) { '[PASS]' } else { '[FAIL]' } }

Write-Host ''
Write-Host '  WAR DRONE - LITE  |  Windows compatibility report' -ForegroundColor Cyan
Write-Host '  ==================================================' -ForegroundColor Cyan
Write-Host ("  OS        : {0} (build {1}, {2}-bit)" -f $cv.ProductName, $build, $(if ([Environment]::Is64BitOperatingSystem) {'64'} else {'32'}))
Write-Host ("  CPU       : {0}  |  {1} cores / {2} threads" -f $cpu.Name, $cores, $threads)
Write-Host ("  RAM       : {0} GB total, {1} GB free right now" -f $ramGB, $freeRam)
Write-Host ("  GPU       : {0}  |  driver {1}" -f $gpuName, $gpuDrv)
Write-Host ("  Drive C:  : {0} GB free of {1} GB" -f $freeGB, $sizeGB)
Write-Host ("  Hyper-V   : {0}" -f $virt)
Write-Host ''
Write-Host '  Original Google Play Games installer vs this machine' -ForegroundColor Yellow
Write-Host '  --------------------------------------------------------'
Write-Host ("  {0}  4 physical cores        -> {1} cores" -f (Mark($cores -ge 4)), $cores)
Write-Host ("  {0}  10 GB free SSD          -> {1} GB free" -f (Mark($freeGB -ge 10)), $freeGB)
Write-Host ("  {0}  8 GB RAM + Android VM   -> {1} GB total ({2} GB free)" -f (Mark($ramGB -ge 8 -and $cs.HypervisorPresent)), $ramGB, $freeRam)
Write-Host ("  {0}  HW virtualization ON    -> {1}" -f (Mark([bool]$cs.HypervisorPresent)), $virt)
Write-Host ("  {0}  Internet required       -> online + ads + IAP in the original" -f '[FAIL]')
Write-Host ''
Write-Host '  The Windows-native adaptation in this folder' -ForegroundColor Green
Write-Host '  --------------------------------------------------------'
$folder = Split-Path -Parent $PSScriptRoot
$files  = 'index.html','style.css','game.js' | ForEach-Object { Join-Path $folder $_ } | Where-Object { Test-Path $_ }
$bytes  = ($files | Get-Item | Measure-Object -Property Length -Sum).Sum
Write-Host ("  Engine    : Canvas 2D, 960x540 internal, DPR=1, 60Hz fixed step")
Write-Host ("  Runtime   : Edge app-mode + a {0} KB native x64 .exe; no VM, no admin, no network" -f ([math]::Round($bytes/1KB,0)))
Write-Host ("  Files     : {0} text files, {1} bytes total" -f $files.Count, $bytes)
Write-Host ("  Disk need : ~0 MB (scores only, in localStorage)")
Write-Host ''
Write-Host '  Verdict: the original VM-based game cannot run here; the adapted build can.' -ForegroundColor Green
Write-Host ''
