param([int]$OwnerId)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Collections.Concurrent;
using System.Threading;
public static class ShowMemory {
  static ConcurrentQueue<string> commands = new ConcurrentQueue<string>();
  public static volatile bool Ended;
  public static void ReadCommands() {
    var thread = new Thread(() => {
      string line;
      while ((line = Console.ReadLine()) != null) commands.Enqueue(line);
      Ended = true;
    });
    thread.IsBackground = true;
    thread.Start();
  }
  public static string NextCommand() { string line; return commands.TryDequeue(out line) ? line : null; }
  [StructLayout(LayoutKind.Sequential)] public struct Counters {
    public uint cb, faults;
    public UIntPtr peakWorking, working, peakPagedPool, pagedPool, peakNonpagedPool, nonpagedPool, pagefile, peakPagefile, privateBytes;
  }
  [DllImport("kernel32.dll", SetLastError=true)] public static extern IntPtr OpenProcess(uint access, bool inherit, int id);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr handle);
  [DllImport("psapi.dll", SetLastError=true)] public static extern bool GetProcessMemoryInfo(IntPtr handle, ref Counters counters, uint size);
}
'@
$targets = @()
$history = @()
[ShowMemory]::ReadCommands()
while ($true) {
  try { $owner = [Diagnostics.Process]::GetProcessById($OwnerId); $owner.Dispose() } catch { break }
  $afterRequests = @()
  while ($null -ne ($line = [ShowMemory]::NextCommand())) {
    $command = $line | ConvertFrom-Json
    if ($null -ne $command.targets) { $targets = @($command.targets) }
    if ($command.phase -eq 'before') {
      $baseline = $history | Where-Object { $_.endedAt -le $command.requestedAt } | Select-Object -Last 1
      @{traceId=$command.traceId;phase='before';sample=$baseline} | ConvertTo-Json -Depth 6 -Compress
    }
    if ($command.phase -eq 'after') { $afterRequests += $command.traceId }
  }
  if ([ShowMemory]::Ended) { break }
  $startedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $samples = @($targets | ForEach-Object {
    $target = $_
    $handle = [ShowMemory]::OpenProcess(0x410, $false, $target.pid)
    try {
      $counters = New-Object ShowMemory+Counters
      $counters.cb = [Runtime.InteropServices.Marshal]::SizeOf($counters)
      if ($handle -eq [IntPtr]::Zero -or -not [ShowMemory]::GetProcessMemoryInfo($handle, [ref]$counters, $counters.cb)) {
        @{ pid=$target.pid; creationTime=$target.creationTime; type=$target.type; error=[Runtime.InteropServices.Marshal]::GetLastWin32Error() }
      } else {
        $observed = [Diagnostics.Process]::GetProcessById($target.pid)
        try { $creationTime = ([DateTimeOffset]$observed.StartTime.ToUniversalTime()).ToUnixTimeMilliseconds() } finally { $observed.Dispose() }
        @{ pid=$target.pid; creationTime=$creationTime; type=$target.type; pageFaults=[long]$counters.faults; workingSetBytes=$counters.working.ToUInt64(); privateBytes=$counters.privateBytes.ToUInt64() }
      }
    } catch {
      @{ pid=$target.pid; creationTime=$target.creationTime; type=$target.type; error='process-unavailable' }
    } finally { if ($handle -ne [IntPtr]::Zero) { [void][ShowMemory]::CloseHandle($handle) } }
  })
  $snapshot = @{ startedAt=$startedAt; endedAt=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); processes=$samples }
  $history = @($history + $snapshot | Select-Object -Last 20)
  foreach ($traceId in $afterRequests) {
    @{traceId=$traceId;phase='after';sample=$snapshot} | ConvertTo-Json -Depth 6 -Compress
  }
  Start-Sleep -Milliseconds 250
}
