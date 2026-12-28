import type { InstalledApp } from '../../shared/types';
import { runPowerShell } from '../utils/powershell';
import { isUwpAppId } from '../utils/winAppId';

export async function listWindowsApps(): Promise<InstalledApp[]> {
  // Encode even zero results as [] so runPowerShell's null indicates a failed
  // command. Only a successful scan may replace a previously cached list.
  const stdout = await runPowerShell(
    "$ErrorActionPreference = 'Stop'; ConvertTo-Json -InputObject @(Get-StartApps) -Compress",
    { timeout: 30000 },
  );
  if (stdout === null) throw new Error('Get-StartApps failed');
  if (!stdout.trim()) return [];

  const apps = JSON.parse(stdout);
  const appArray = Array.isArray(apps) ? apps : [apps];

  return appArray
    .filter(
      (app: { Name?: string; AppID?: string }) => app.Name && app.AppID && isUwpAppId(app.AppID),
    )
    .map((app: { Name: string; AppID: string }) => ({
      label: app.Name,
      filePath: `shell:AppsFolder\\${app.AppID}`,
    }));
}
