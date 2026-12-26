#requires -Version 5.1
<#
.SYNOPSIS
Restore normal priority on an existing MaxLaunchpad logon task.
.DESCRIPTION
Task Scheduler defaults to priority 7 (BelowNormal) when Priority is omitted.
This sets priority 4 (Normal), preserving the task's action, logon trigger and privileges.
The original task XML is backed up before any change. Use -WhatIf to inspect only.
#>
[CmdletBinding(SupportsShouldProcess)]
param(
    [string]$TaskName = 'MaxLaunchpad Startup',
    [string]$TaskPath = '\',
    [string]$InstallRoot = (Join-Path $env:LOCALAPPDATA 'MaxLaunchpad'),
    [string]$BackupDirectory = (Join-Path $env:USERPROFILE '.config\MaxLaunchpad\backups')
)

$ErrorActionPreference = 'Stop'
$task = Get-ScheduledTask -TaskName $TaskName -TaskPath $TaskPath
$actions = @($task.Actions)
$expectedRoot = [IO.Path]::GetFullPath($InstallRoot).TrimEnd('\') + '\'
if ($actions.Count -ne 1 -or -not $actions[0].Execute) {
    throw 'Expected one MaxLaunchpad executable action.'
}
$executable = [IO.Path]::GetFullPath([Environment]::ExpandEnvironmentVariables($actions[0].Execute))
$isApp = [IO.Path]::GetFileName($executable) -ieq 'MaxLaunchpad.exe'
$isUpdater = [IO.Path]::GetFileName($executable) -ieq 'Update.exe' -and $actions[0].Arguments -match '^--processStart\s+MaxLaunchpad\.exe$'
if (-not $executable.StartsWith($expectedRoot, [StringComparison]::OrdinalIgnoreCase) -or -not ($isApp -or $isUpdater)) {
    throw 'The task action does not launch MaxLaunchpad from the selected installation.'
}

$previousPriority = [int]$task.Settings.Priority
$backup = $null
if ($previousPriority -ne 4 -and $PSCmdlet.ShouldProcess(($TaskPath + $TaskName), 'Set startup priority to Normal (4)')) {
    New-Item -ItemType Directory -Path $BackupDirectory -Force | Out-Null
    $backup = Join-Path $BackupDirectory ('startup-task-' + [guid]::NewGuid().ToString('N') + '.xml')
    Export-ScheduledTask -TaskName $TaskName -TaskPath $TaskPath | Set-Content -LiteralPath $backup -Encoding Unicode
    $settings = $task.Settings
    $settings.Priority = 4
    Set-ScheduledTask -TaskName $TaskName -TaskPath $TaskPath -Settings $settings | Out-Null
}

$currentTask = Get-ScheduledTask -TaskName $TaskName -TaskPath $TaskPath
[pscustomobject]@{
    Task = $TaskPath + $TaskName
    PreviousPriority = $previousPriority
    CurrentPriority = [int]$currentTask.Settings.Priority
    ExpectedPriority = 4
    Backup = $backup
} | ConvertTo-Json -Compress
