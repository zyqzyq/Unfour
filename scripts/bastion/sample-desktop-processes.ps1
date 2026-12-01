# Read-only sampling of a running Unfour instance. Emits one JSON record per sample.
param(
    [Parameter(Mandatory = $true)][int]$AppProcessId,
    [ValidateRange(3, 3600)][int]$Seconds = 60,
    [switch]$CheckQuietHost
)
$ErrorActionPreference = 'Stop'
$app = Get-Process -Id $AppProcessId
$desktops = @(Get-Process -Name dwm | Where-Object SessionId -eq $app.SessionId)
$logical = [Environment]::ProcessorCount
$clock = [Diagnostics.Stopwatch]::StartNew()
$nextRefresh = 0
while ($clock.Elapsed.TotalSeconds -lt $Seconds -and !$app.HasExited) {
    if ($clock.Elapsed.TotalSeconds -ge $nextRefresh) {
        if ($CheckQuietHost) {
            $workloads = @(Get-CimInstance -Query 'SELECT Name, ProcessId, ExecutablePath, CommandLine FROM Win32_Process' |
                Where-Object {
                    $_.Name -match '^(cargo|rustc|clippy-driver|link|msbuild|vstest\.console)\.exe$' -or
                    $_.ExecutablePath -match '[\\/]target[\\/](debug|release)[\\/]deps[\\/]' -or
                    ($_.Name -match '^node(\.exe)?$' -and $_.CommandLine -match '(vitest|jest[\\/]bin|playwright[^"]*\btest\b|tsc(\.js)?["\s]|eslint[\\/]bin|vite(\.js)?["\s]+build)')
                } | ForEach-Object { [string]$_.Name + '#' + $_.ProcessId })
        }
        $groups = @{}
        $groups[$AppProcessId] = 'unfour'
        $web = @(Get-CimInstance -Query "SELECT ProcessId, ParentProcessId FROM Win32_Process WHERE Name='msedgewebview2.exe'")
        do {
            $oldCount = $groups.Count
            foreach ($process in $web) {
                if ($groups.ContainsKey([int]$process.ParentProcessId)) {
                    $groups[[int]$process.ProcessId] = 'webview2'
                }
            }
        } while ($groups.Count -ne $oldCount)
        foreach ($desktop in $desktops) { $groups[$desktop.Id] = 'dwm' }
        $nextRefresh = $clock.Elapsed.TotalSeconds + 5
    }
    $where = ($groups.Keys | ForEach-Object { "IDProcess=$_" }) -join ' OR '
    $counters = Get-CimInstance -Query ("SELECT IDProcess, PercentProcessorTime, Timestamp_Sys100NS, WorkingSet FROM Win32_PerfRawData_PerfProc_Process WHERE " + $where)
    $rows = @(foreach ($counter in $counters) {
        [ordered]@{
            group = $groups[[int]$counter.IDProcess]
            id = $counter.IDProcess
            cpu100ns = [long]$counter.PercentProcessorTime
            workingSetBytes = [long]$counter.WorkingSet
            clock100ns = [long]$counter.Timestamp_Sys100NS
        }
    })
    $sample = [ordered]@{
        timeMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
        logicalProcessors = $logical
        rows = $rows
    }
    if ($CheckQuietHost) { $sample['workloads'] = $workloads }
    $sample | ConvertTo-Json -Compress -Depth 4
    Start-Sleep -Milliseconds 1000
}
