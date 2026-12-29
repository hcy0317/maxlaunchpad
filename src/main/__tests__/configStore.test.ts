import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

jest.mock('electron', () => ({
  app: {
    isPackaged: false,
  },
  dialog: {
    showMessageBox: jest.fn(() => Promise.resolve()),
  },
}));

jest.mock('../logger', () => ({
  debug: jest.fn(),
  error: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
}));

describe('configStore legacy custom styles', () => {
  const originalXdgConfigHome = process.env.XDG_CONFIG_HOME;
  let tempConfigHome: string;

  beforeEach(() => {
    jest.resetModules();
    tempConfigHome = fs.mkdtempSync(path.join(os.tmpdir(), 'maxlaunchpad-config-'));
    process.env.XDG_CONFIG_HOME = tempConfigHome;
  });

  afterEach(() => {
    if (originalXdgConfigHome === undefined) {
      delete process.env.XDG_CONFIG_HOME;
    } else {
      process.env.XDG_CONFIG_HOME = originalXdgConfigHome;
    }
    fs.rmSync(tempConfigHome, { force: true, recursive: true });
  });

  it('does not expose or load the deleted class custom style', async () => {
    const stylesDir = path.join(tempConfigHome, 'MaxLaunchpad', 'styles');
    fs.mkdirSync(stylesDir, { recursive: true });
    fs.writeFileSync(path.join(stylesDir, 'class.css'), 'body { color: red; }', 'utf8');
    fs.writeFileSync(path.join(stylesDir, 'modern.css'), 'body { color: blue; }', 'utf8');

    const { listCustomStyles, loadCustomStyleContent } = await import('../configStore');

    expect(listCustomStyles()).toEqual(['modern']);
    expect(loadCustomStyleContent('class')).toBeNull();
  });

  it('copies the bundled modern style template into fresh config dirs', async () => {
    const { listCustomStyles, loadCustomStyleContent, loadSettings } = await import(
      '../configStore'
    );

    loadSettings();

    const modernStylePath = path.join(tempConfigHome, 'MaxLaunchpad', 'styles', 'modern.css');
    const modernStyle = loadCustomStyleContent('modern');
    expect(fs.existsSync(modernStylePath)).toBe(true);
    expect(listCustomStyles()).toEqual(expect.arrayContaining(['modern']));
    expect(modernStyle).toContain('--ml-surface');
    expect(modernStyle).toContain('--ml-font: var(--app-font-family);');
    expect(modernStyle).toContain('body.custom-style-modern .tabbed-keyboard-panel');
    expect(modernStyle).toContain('body.custom-style-modern .modal-content');
  });

  it('migrates a stale class customStyle setting back to default', async () => {
    const settingsPath = path.join(tempConfigHome, 'MaxLaunchpad', 'settings.yaml');
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.writeFileSync(
      settingsPath,
      [
        'hotkey:',
        '  modifiers:',
        '    - Alt',
        "  key: '`'",
        'activeTabOnShow: lastUsed',
        'lockWindowCenter: true',
        'launchOnStartup: true',
        'startInTray: false',
        'theme: dark',
        'language: zh',
        'customStyle: class',
        'windowSize:',
        '  width: 1000',
        '  height: 600',
        'hideElements:',
        '  menu: false',
        '  buttonIcons: false',
        '  buttonText: false',
        '  emptyButtons: false',
        '  rowF: false',
        '  row1: false',
        '  row2: false',
        '  row3: false',
      ].join('\n'),
      'utf8',
    );

    const { loadSettings } = await import('../configStore');

    expect(loadSettings().customStyle).toBe('default');
  });

  it('defaults missing menu reveal key to Alt for old settings files', async () => {
    const settingsPath = path.join(tempConfigHome, 'MaxLaunchpad', 'settings.yaml');
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.writeFileSync(
      settingsPath,
      [
        'hotkey:',
        '  modifiers:',
        '    - Alt',
        "  key: '`'",
        'activeTabOnShow: lastUsed',
        'lockWindowCenter: true',
        'launchOnStartup: true',
        'startInTray: false',
        'theme: dark',
        'language: zh',
        'customStyle: default',
        'windowSize:',
        '  width: 1000',
        '  height: 600',
        'hideElements:',
        '  menu: false',
        '  buttonIcons: false',
        '  buttonText: false',
        '  emptyButtons: false',
        '  rowF: false',
        '  row1: false',
        '  row2: false',
        '  row3: false',
      ].join('\n'),
      'utf8',
    );

    const { loadSettings } = await import('../configStore');

    expect(loadSettings().menuRevealKey).toBe('Alt');
  });

  it('does not default missing language so i18next can detect it', async () => {
    const settingsPath = path.join(tempConfigHome, 'MaxLaunchpad', 'settings.yaml');
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.writeFileSync(
      settingsPath,
      [
        'hotkey:',
        '  modifiers:',
        '    - Alt',
        "  key: '`'",
        'activeTabOnShow: lastUsed',
        'lockWindowCenter: true',
        'launchOnStartup: true',
        'startInTray: false',
        'theme: dark',
        'customStyle: default',
        'windowSize:',
        '  width: 1000',
        '  height: 600',
        'hideElements:',
        '  menu: false',
        '  buttonIcons: false',
        '  buttonText: false',
        '  emptyButtons: false',
        '  rowF: false',
        '  row1: false',
        '  row2: false',
        '  row3: false',
      ].join('\n'),
      'utf8',
    );

    const { loadSettings } = await import('../configStore');

    expect(loadSettings().language).toBeUndefined();
  });

  it('persists window ratios as the canonical layout and removes legacy size anchors', async () => {
    const { loadSettings, saveSettings } = await import('../configStore');
    const settings = loadSettings();

    saveSettings({
      ...settings,
      windowSize: { width: 1247, height: 732 },
      windowScaleBasis: { width: 2458, height: 1383 },
    });

    saveSettings({
      ...settings,
      windowSizeRatio: { width: 0.5073, height: 0.5293 },
      windowSize: { width: 1247, height: 732 },
      windowScaleBasis: { width: 2458, height: 1383 },
    });

    const settingsPath = path.join(tempConfigHome, 'MaxLaunchpad', 'settings.yaml');
    const saved = fs.readFileSync(settingsPath, 'utf8');
    expect(saved).toContain('windowSizeRatio:');
    expect(saved).toContain('width: 0.5073');
    expect(saved).not.toContain('\nwindowSize:');
    expect(saved).not.toContain('\nwindowScaleBasis:');

    const backupsDir = path.join(tempConfigHome, 'MaxLaunchpad', 'backups');
    const migrationBackups = fs
      .readdirSync(backupsDir)
      .filter((name) => name.startsWith('settings.pre-window-ratio-migration-'));
    expect(migrationBackups).toHaveLength(1);
    const backup = fs.readFileSync(path.join(backupsDir, migrationBackups[0]), 'utf8');
    expect(backup).toContain('windowSize:');
    expect(backup).toContain('windowScaleBasis:');
  });

  it('leaves identical profile bytes untouched and backs up the previous version on change', async () => {
    const { loadProfile, saveProfile } = await import('../configStore');
    const profilePath = path.join(tempConfigHome, 'MaxLaunchpad', 'work.yaml');
    const profile = { tabs: [{ id: '1', label: 'Work' }], keys: [] };
    saveProfile(profile, profilePath);
    const original = fs.readFileSync(profilePath, 'utf8');
    const previousTime = new Date('2020-01-02T03:04:05Z');
    fs.utimesSync(profilePath, previousTime, previousTime);

    saveProfile(loadProfile(profilePath), profilePath);
    expect(fs.statSync(profilePath).mtimeMs).toBe(previousTime.getTime());
    const backups = path.join(tempConfigHome, 'MaxLaunchpad', 'backups');
    expect(fs.existsSync(backups)).toBe(false);

    saveProfile({ tabs: [], keys: [] }, profilePath);
    const backupNames = fs.readdirSync(backups);
    expect(backupNames).toHaveLength(1);
    expect(fs.readFileSync(path.join(backups, backupNames[0]), 'utf8')).toBe(original);
    expect(loadProfile(profilePath).tabs[0].label).toBe('');
  });
});
