import { app, NativeImage, nativeImage } from 'electron';
import { readFile } from 'fs/promises';

import type { KeyConfig } from '../../shared/types';
import { isUwpAppId, parseAppUserModelId } from '../utils/winAppId';
import { createIconQuery } from './winBatch';

export async function extractIcon(keyConfig: KeyConfig): Promise<NativeImage | null> {
  const strategies = getExtractionStrategies(keyConfig);

  for (const strategy of strategies) {
    const icon = await strategy();
    if (icon) return icon;
  }

  return null;
}

type IconSource =
  | { type: 'clsid-exe'; path: string }
  | { type: 'uwp-app'; appId: string; fallbackPath: string }
  | { type: 'shell-app'; appId: string; fallbackPath: string }
  | { type: 'exe-file'; path: string }
  | { type: 'lnk-file'; path: string }
  | { type: 'generic-file'; path: string }
  | { type: 'none' };

function identifyIconSource(keyConfig: KeyConfig): IconSource {
  const targetPath = keyConfig.iconPath || keyConfig.filePath;
  const appId = parseAppUserModelId(keyConfig.filePath) || parseAppUserModelId(keyConfig.arguments);

  if (appId) {
    const clsidExePath = parseClsidExePath(appId);
    if (clsidExePath) {
      return { type: 'clsid-exe', path: clsidExePath };
    }
    if (isUwpAppId(appId)) {
      return { type: 'uwp-app', appId, fallbackPath: targetPath };
    }
    return { type: 'shell-app', appId, fallbackPath: targetPath };
  }

  if (!targetPath) {
    return { type: 'none' };
  }

  if (targetPath.toLowerCase().endsWith('.exe')) {
    return { type: 'exe-file', path: targetPath };
  }

  if (targetPath.toLowerCase().endsWith('.lnk')) {
    return { type: 'lnk-file', path: targetPath };
  }

  return { type: 'generic-file', path: targetPath };
}

function getExtractionStrategies(keyConfig: KeyConfig): Array<() => Promise<NativeImage | null>> {
  const source = identifyIconSource(keyConfig);

  switch (source.type) {
    case 'clsid-exe':
    case 'exe-file':
    case 'lnk-file':
      return [
        () => extractJumboIcon(source.path),
        () => extractAssociatedIcon(source.path),
        () => getSystemIcon(source.path, 'large'),
      ];

    case 'uwp-app':
      return [
        () => extractUwpAppIcon(source.appId),
        () => getSystemIcon(source.fallbackPath, 'large'),
      ];

    case 'shell-app':
      return [
        () => extractWin32AppIconByAppId(source.appId),
        () => getSystemIcon(source.fallbackPath, 'large'),
      ];

    case 'generic-file':
      return [() => extractJumboIcon(source.path), () => getSystemIcon(source.path, 'normal')];

    case 'none':
      return [];
  }
}

// Known Windows CLSID (Known Folder GUIDs) mappings
// Values are environment variable names or direct paths
const CLSID_FOLDERS: Record<string, string> = {
  '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}': '%SystemRoot%\\System32',
  '{D65231B0-B2F1-4857-A4CE-A8E7C6EA7D27}': '%SystemRoot%\\SysWOW64',
  '{6D809377-6AF0-444B-8957-A3773F02200E}': '%ProgramFiles%', // ProgramFilesX64
  '{7C5A40EF-A0FB-4BFC-874A-C0F2E0B9FA8E}': '%ProgramFiles(x86)%', // ProgramFilesX86
  '{905E63B6-C1BF-494E-B29C-65B732D3D21A}': '%ProgramFiles%', // ProgramFiles
  '{F7F1ED05-9F6D-47A2-AAAE-29D317C6F066}': '%ProgramFiles%\\Common Files', // ProgramFilesCommon
};

function expandEnvVars(path: string): string {
  return path.replace(/%([^%]+)%/g, (_, name) => process.env[name] || `%${name}%`);
}

/**
 * Parse CLSID-based exe path (e.g., {1AC14E77-...}\magnify.exe)
 * Returns the actual file system path or null
 */
function parseClsidExePath(appId: string): string | null {
  const match = appId.match(/^(\{[0-9A-Fa-f-]+\})\\(.+\.exe)$/i);
  if (!match) return null;

  const [, clsid, relativePath] = match;
  const baseFolder = CLSID_FOLDERS[clsid.toUpperCase()];
  if (!baseFolder) return null;

  return expandEnvVars(`${baseFolder}\\${relativePath}`);
}

async function getSystemIcon(
  path: string,
  size: 'small' | 'normal' | 'large',
): Promise<NativeImage | null> {
  try {
    return await app.getFileIcon(path, { size });
  } catch {
    return null;
  }
}

function createPngQuery(script: string) {
  const query = createIconQuery(script);
  return async (filePath: string): Promise<NativeImage | null> => {
    const base64 = await query(filePath);
    if (!base64) return null;
    const icon = nativeImage.createFromBuffer(Buffer.from(base64, 'base64'));
    return icon.isEmpty() ? null : icon;
  };
}

const extractAssociatedIcon = createPngQuery(`
Add-Type -AssemblyName System.Drawing
function Resolve-LaunchpadIcon($target) {
  if ($target -like '*.lnk') {
    $wsh = New-Object -ComObject WScript.Shell
    $target = $wsh.CreateShortcut($target).TargetPath
    if (-not $target -or -not (Test-Path -LiteralPath $target)) { return $null }
  }
  $icon = [System.Drawing.Icon]::ExtractAssociatedIcon($target)
  if (-not $icon) { return $null }
  $bitmap = $icon.ToBitmap()
  $ms = New-Object System.IO.MemoryStream
  try {
    $bitmap.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    return [Convert]::ToBase64String($ms.ToArray())
  } finally {
    $ms.Dispose(); $bitmap.Dispose(); $icon.Dispose()
  }
}`);

// PowerShell script that extracts a 256×256 (SHIL_JUMBO) shell icon for any file path.
const extractJumboIcon = createPngQuery(`
Add-Type -AssemblyName System.Drawing
$sdPath = [System.Reflection.Assembly]::GetAssembly([System.Drawing.Bitmap]).Location

Add-Type -TypeDefinition @"
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;

public class JumboIcon {
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern uint PrivateExtractIcons(string lpszFile, int nIconIndex, int cxIcon, int cyIcon, IntPtr[] phicon, uint[] piconid, uint nIcons, uint flags);

    [DllImport("user32.dll")]
    static extern bool DestroyIcon(IntPtr h);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern IntPtr LoadLibraryEx(string lpFileName, IntPtr hFile, uint dwFlags);
    
    [DllImport("kernel32.dll")]
    static extern bool FreeLibrary(IntPtr hModule);
    
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr FindResourceW(IntPtr hModule, IntPtr lpName, IntPtr lpType);
    
    [DllImport("kernel32.dll")]
    static extern IntPtr LoadResource(IntPtr hModule, IntPtr hResInfo);
    
    [DllImport("kernel32.dll")]
    static extern IntPtr LockResource(IntPtr hResData);
    
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern bool EnumResourceNamesW(IntPtr hModule, IntPtr lpType, EnumResNameProc lpEnumFunc, IntPtr lParam);

    // Delegate definition for resource enumeration
    delegate bool EnumResNameProc(IntPtr hModule, IntPtr lpType, IntPtr lpName, IntPtr lParam);

    // Static reference to prevent Garbage Collector from reclaiming the delegate during P/Invoke
    private static EnumResNameProc _enumProc;

    private static bool HasRealJumboIcon(string path) {
        // LOAD_LIBRARY_AS_DATAFILE (0x02) to avoid executing code
        IntPtr hModule = LoadLibraryEx(path, IntPtr.Zero, 0x00000002);
        if (hModule == IntPtr.Zero) return false;

        bool found = false;
        
        // Assigning to a static variable to ensure it stays in memory during the call
        _enumProc = (hm, type, name, lp) => {
            IntPtr hResInfo = FindResourceW(hm, name, type);
            if (hResInfo == IntPtr.Zero) return true;

            IntPtr hResData = LoadResource(hm, hResInfo);
            IntPtr pData = LockResource(hResData);
            if (pData == IntPtr.Zero) return true;

            // Header: 6 bytes. Number of icons: at offset 4 (Int16)
            short count = Marshal.ReadInt16(pData, 4);
            for (int i = 0; i < count; i++) {
                // Each GRPICONDIRENTRY is 14 bytes. Width is at offset 6 + (i * 14)
                // A width value of 0 indicates 256px
                if (Marshal.ReadByte(pData, 6 + i * 14) == 0) {
                    found = true;
                    return false; // Stop enumerating
                }
            }
            return true;
        };

        try {
            // RT_GROUP_ICON = 14
            EnumResourceNamesW(hModule, (IntPtr)14, _enumProc, IntPtr.Zero);
            return found;
        } catch { 
            return false; 
        } finally {
            FreeLibrary(hModule);
            _enumProc = null; // Clear reference
        }
    }

    public static string Extract(string path) {
        if (!File.Exists(path) || !HasRealJumboIcon(path)) return null;

        IntPtr[] phicon = new IntPtr[1];
        uint[] piconid = new uint[1];

        // Request 256x256 icon directly from the first index
        uint count = PrivateExtractIcons(path, 0, 256, 256, phicon, piconid, 1, 0);
        
        if (count > 0 && phicon[0] != IntPtr.Zero) {
            try {
                using (Icon icon = Icon.FromHandle(phicon[0]))
                using (Bitmap bmp = icon.ToBitmap()) {
                    // Check if the OS actually returned a 256px image or just a stretched smaller one
                    if (bmp.Width < 256) return null;

                    using (MemoryStream ms = new MemoryStream()) {
                        bmp.Save(ms, ImageFormat.Png);
                        return Convert.ToBase64String(ms.ToArray());
                    }
                }
            } finally {
                DestroyIcon(phicon[0]);
            }
        }
        return null;
    }
}
"@ -ReferencedAssemblies $sdPath

function Resolve-LaunchpadIcon($filePath) {
  return [JumboIcon]::Extract($filePath)
}
`);

const queryUwpLogoPath = createIconQuery(`
$packages = @{}
foreach ($pkg in (Get-AppxPackage)) {
  $family = $pkg.PackageFamilyName
  if ($family -in $targets -and -not $packages.ContainsKey($family)) {
    $packages[$family] = $pkg
  }
}

function Resolve-LaunchpadIcon($family) {
  $pkg = $packages[$family]
  if (-not $pkg) { return $null }

  $manifestPath = Join-Path $pkg.InstallLocation 'AppxManifest.xml'
  if (-not (Test-Path -LiteralPath $manifestPath)) { return $null }

  [xml]$manifest = Get-Content -LiteralPath $manifestPath
  $app = $manifest.Package.Applications.Application | Select-Object -First 1
  $logoPath = $app.VisualElements.Square44x44Logo
  if (-not $logoPath) { $logoPath = $app.VisualElements.Square150x150Logo }
  if (-not $logoPath) { return $null }

  $logoDir = Join-Path $pkg.InstallLocation (Split-Path $logoPath)
  $baseName = [IO.Path]::GetFileNameWithoutExtension($logoPath)
  $ext = [IO.Path]::GetExtension($logoPath)
  foreach ($suffix in @('.scale-200','.scale-150','.scale-125','.scale-100','')) {
    $p = Join-Path $logoDir "$baseName$suffix$ext"
    if (Test-Path -LiteralPath $p) { return $p }
  }

  $assetsDir = Join-Path $pkg.InstallLocation 'Assets'
  if (Test-Path -LiteralPath $assetsDir) {
    Get-ChildItem -LiteralPath $assetsDir -Filter '*.png' |
      Where-Object { $_.Name -match 'Logo|Icon' } |
      Sort-Object Length -Descending |
      Select-Object -First 1 -ExpandProperty FullName
  }
}`);

async function extractUwpAppIcon(appUserModelId: string): Promise<NativeImage | null> {
  const family = appUserModelId.split('!')[0];
  if (!family) return null;
  const logo = await queryUwpLogoPath(family);
  if (!logo) return null;

  try {
    const icon = nativeImage.createFromBuffer(await readFile(logo));
    return icon.isEmpty() ? null : icon;
  } catch {
    return null;
  }
}

/**
 * Find exe path for Win32 app registered with AppUserModelId (non-UWP)
 * Strategy: 1) Find exe via Start Menu shortcuts  2) Search common install directories
 */
const findWin32AppExePath = createIconQuery(`
$ErrorActionPreference = 'SilentlyContinue'

# Enumerate the apps and shortcuts once for this batch, preserving Start Menu order.
$shell = New-Object -ComObject Shell.Application
$appNames = @{}
foreach ($item in $shell.NameSpace('shell:AppsFolder').Items()) {
  if ($item.Path -in $targets -and -not $appNames.ContainsKey($item.Path)) {
    $appNames[$item.Path] = $item.Name
  }
}
$wsh = New-Object -ComObject WScript.Shell
$smUser = [Environment]::GetFolderPath('StartMenu') + '\\Programs'
$smCommon = [Environment]::GetFolderPath('CommonStartMenu') + '\\Programs'
$shortcuts = foreach ($dir in @($smUser, $smCommon)) {
  if (Test-Path -LiteralPath $dir) { Get-ChildItem -LiteralPath $dir -Filter '*.lnk' -Recurse }
}
$x86 = [Environment]::GetEnvironmentVariable('ProgramFiles(x86)')
$localPrograms = Join-Path $env:LOCALAPPDATA 'Programs'

function Resolve-LaunchpadIcon($appId) {
  $searchNames = @($appNames[$appId], $appId.Split('.')[-1]) |
    Where-Object { $_ } | Select-Object -Unique
  foreach ($lnk in $shortcuts) {
    foreach ($name in $searchNames) {
      if ($lnk.BaseName -eq $name -or $lnk.BaseName -like "*$name*") {
        $target = $wsh.CreateShortcut($lnk.FullName).TargetPath
        if ($target -and (Test-Path -LiteralPath $target)) { return $target }
      }
    }
  }
  foreach ($dir in @($localPrograms, $env:LOCALAPPDATA, $env:APPDATA, $env:ProgramFiles, $x86)) {
    if (-not $dir) { continue }
    foreach ($name in $searchNames) {
      $subDir = Join-Path $dir $name
      if (Test-Path -LiteralPath $subDir) {
        $exe = Get-ChildItem -LiteralPath $subDir -Filter '*.exe' -Recurse |
          Where-Object { $_.Name -notmatch 'unins|update|crash' } |
          Select-Object -First 1
        if ($exe) { return $exe.FullName }
      }
    }
  }
}`);

async function extractWin32AppIconByAppId(appUserModelId: string): Promise<NativeImage | null> {
  const targetPath = await findWin32AppExePath(appUserModelId);
  if (!targetPath) return null;

  // Prefer 256×256 jumbo icon; fall back to exe extraction or system icon
  const jumbo = await extractJumboIcon(targetPath);
  if (jumbo) return jumbo;

  if (targetPath.toLowerCase().endsWith('.exe')) {
    return extractAssociatedIcon(targetPath);
  }
  return getSystemIcon(targetPath, 'large');
}
