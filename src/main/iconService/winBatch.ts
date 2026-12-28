import { runPowerShell } from '../utils/powershell';

// Collect one burst of disk misses. Leave room for the script on the Windows command
// line and for the base64 PNGs in runPowerShell's 10 MiB stdout buffer.
const BATCH_DELAY_MS = 10;
const MAX_TARGETS = 16;
const MAX_INPUT_BYTES = 16 * 1024;
// A full visible keyboard fits in three jumbo batches. Bound process pressure
// when more tabs are visited before earlier requests have completed.
const MAX_ACTIVE_BATCHES = 4;
const MAX_NETWORK_BATCHES = MAX_ACTIVE_BATCHES - 1;
let activeBatches = 0;
let activeNetworkBatches = 0;
const waiting: Array<{ network: boolean; start: () => void }> = [];

interface Batch {
  targets: string[];
  bytes: number;
  results: Promise<unknown[]>;
}

// Start the oldest eligible batch. Slow shares leave one slot for local work,
// and a waiting share gets its turn as soon as a network slot is free.
function startNextBatch(): void {
  if (activeBatches >= MAX_ACTIVE_BATCHES) return;
  const index = waiting.findIndex(
    ({ network }) => !network || activeNetworkBatches < MAX_NETWORK_BATCHES,
  );
  if (index < 0) return;
  const [next] = waiting.splice(index, 1);
  activeBatches++;
  if (next.network) activeNetworkBatches++;
  next.start();
}

async function runBatch(script: string, targets: string[], network: boolean): Promise<unknown[]> {
  await new Promise<void>((start) => {
    waiting.push({ network, start });
    startNextBatch();
  });

  // Pass file names as data, including quotes and non-ASCII paths. Index the response
  // by input position so a failed extraction cannot shift later icons to another key.
  try {
    const payload = Buffer.from(JSON.stringify(targets)).toString('base64');
    const output = await runPowerShell(`
$ErrorActionPreference = 'Stop'
[string[]]$targets = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${payload}')) | ConvertFrom-Json
${script}
$results = [string[]]::new($targets.Count)
for ($index = 0; $index -lt $targets.Count; $index++) {
  try { $results[$index] = Resolve-LaunchpadIcon $targets[$index] } catch {}
}
ConvertTo-Json -InputObject $results -Compress`);
    if (!output) return [];
    const results: unknown = JSON.parse(output);
    return Array.isArray(results) && results.length === targets.length ? results : [];
  } catch {
    return [];
  } finally {
    activeBatches--;
    if (network) activeNetworkBatches--;
    startNextBatch();
  }
}

function createBatchQueue(script: string, network: boolean) {
  let pending: Batch | undefined;

  function startBatch(): Batch {
    const targets: string[] = [];
    const results = new Promise<void>((resolve) => setTimeout(resolve, BATCH_DELAY_MS)).then(() => {
      if (pending?.targets === targets) pending = undefined;
      return runBatch(script, targets, network);
    });
    return { targets, bytes: 0, results };
  }

  return async (target: string): Promise<string | null> => {
    // Distinct launch arguments can resolve to the same file. Share only after
    // choosing the strategy and its exact target, preserving shell app identities.
    let index = pending?.targets.indexOf(target) ?? -1;
    if (!pending || index < 0) {
      const bytes = Buffer.byteLength(JSON.stringify(target)) + 1;
      if (bytes > MAX_INPUT_BYTES) return null;
      if (
        !pending ||
        pending.targets.length >= MAX_TARGETS ||
        pending.bytes + bytes > MAX_INPUT_BYTES
      ) {
        pending = startBatch();
      }
      pending.bytes += bytes;
      index = pending.targets.push(target) - 1;
    }
    const result = (await pending.results)[index];
    return typeof result === 'string' && result ? result : null;
  };
}

/** An unreachable share must not make a whole batch of local files time out. */
export function createIconQuery(script: string) {
  const local = createBatchQueue(script, false);
  const network = createBatchQueue(script, true);
  return (target: string) => {
    // Device paths such as \\?\C:\ are local, but \\?\UNC\server\share is remote.
    const share = /^[\\/]{2}(?:[^?.]|[?][\\/]UNC[\\/])/i.test(target);
    return share ? network(target) : local(target);
  };
}
