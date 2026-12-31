// Run from the repository root: node scripts/benchmark-modal-lists.cjs
process.env.NODE_ENV = 'production';
require('ts-node/register/transpile-only');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { setImmediate: nextTurn } = require('node:timers/promises');
// Use Jest's DOM runtime without assuming its dependencies are hoisted.
const { JSDOM } = createRequire(require.resolve('jest-environment-jsdom'))('jsdom');
const { window } = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
Object.assign(globalThis, { window, document: window.document });
window.HTMLElement.prototype.scrollIntoView ??= () => {};

const { createElement: h, useLayoutEffect } = require('react');
const { createRoot } = require('react-dom/client');
const { flushSync } = require('react-dom');
const i18n = require('../src/renderer/i18n').default;
const { AppStateProvider, useAppState, useDispatch } = require('../src/renderer/state/store');
const { InstalledAppPicker } = require('../src/renderer/components/modals/InstalledAppPicker');
const { OptionsModal } = require('../src/renderer/components/modals/OptionsModal');

const apps = Array.from({ length: 500 }, (_, i) => ({
  label: `${i % 2 ? 'Tool' : 'Editor'} ${i}`,
  filePath: `/apps/${i}`,
}));
const fonts = apps.map((_, i) => `Font ${String(i).padStart(3, '0')}`);
window.electronAPI = {
  listInstalledApps: async () => ({ apps }),
  listSystemFonts: async () => ({ fonts }),
  listStyles: async () => ({ styles: ['default'] }),
  setWindowAutoHideSuspended: async () => {},
};

const root = createRoot(document.getElementById('root'));
async function waitFor(ready) {
  const deadline = performance.now() + 5000;
  while (!ready()) {
    assert.ok(performance.now() < deadline, `Timed out: ${ready}`);
    await nextTurn();
  }
}

function measure(action) {
  const start = performance.now();
  flushSync(action);
  return performance.now() - start;
}

function benchmark(run) {
  for (let i = 0; i < 3; i++) run();
  const samples = Array.from({ length: 11 }, run);
  for (const key of Object.keys(samples[0])) {
    const values = samples.map((sample) => sample[key]).sort((a, b) => a - b);
    console.log(`${key} (median of 11): ${+values[5].toFixed(3)}`);
  }
}

async function picker() {
  flushSync(() => root.render(h(InstalledAppPicker, { onSelect: () => {} })));
  const input = document.querySelector('input');
  const rows = () => [...document.querySelectorAll('.app-picker-dropdown .dropdown-item')];
  flushSync(() => input.focus());
  await waitFor(() => rows().length === 500);
  const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  const search = (text) =>
    measure(() => {
      setValue.call(input, text);
      input.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
  const tools = apps.filter((app) => app.label.startsWith('Tool'));
  benchmark(() => {
    const initial = new Map(rows().map((row) => [row.textContent, row]));
    const filterMs = search('Tool');
    const filtered = rows();
    assert.deepEqual(
      filtered.map((row) => row.textContent),
      tools.map((app) => app.label),
    );
    const reusedOf250 = filtered.filter((row) => initial.get(row.textContent) === row).length;
    const clearMs = search('');
    assert.deepEqual(
      rows().map((row) => row.textContent),
      apps.map((app) => app.label),
    );
    return { filterMs, clearMs, reusedOf250 };
  });
}

async function options() {
  let settings;
  function Probe() {
    const dispatch = useDispatch();
    settings = useAppState().settings;
    useLayoutEffect(() => {
      dispatch({
        type: 'SET_CONFIG',
        profile: { keys: [], tabs: [] },
        settings: {
          theme: 'system',
          customStyle: 'default',
          launchOnStartup: false,
          startInTray: false,
          fontFamily: fonts.at(-1),
        },
      });
    }, [dispatch]);
    return settings && h(OptionsModal);
  }
  flushSync(() => root.render(h(AppStateProvider, null, h(Probe))));
  const font = document.getElementById('system-font-family');
  await waitFor(() => font.options.length === 501);
  assert.equal(font.selectedIndex, 500);
  const selected = font.options[500];
  const tray = [...document.querySelectorAll('label')].find(
    (label) => label.textContent === i18n.t('modals.options.startInTray'),
  ).control;
  function toggle() {
    const expected = !settings.startInTray;
    const toggleTrayMs = measure(() => tray.click());
    assert.equal(tray.checked, expected);
    assert.equal(settings.startInTray, expected);
    assert.ok(selected.isConnected && font.options[500] === selected, 'Font options remounted');
    assert.equal(font.value, fonts.at(-1));
    return { toggleTrayMs };
  }
  benchmark(toggle);

  // Instrument one separate click so getter overhead stays out of the timings.
  const { get } = Object.getOwnPropertyDescriptor(window.HTMLOptionElement.prototype, 'value');
  let reads = 0;
  for (const option of font.options) {
    Object.defineProperty(option, 'value', {
      get() {
        reads++;
        return get.call(this);
      },
    });
  }
  toggle();
  console.log(`Font option value reads per tray toggle: ${reads}`);
}

picker()
  .then(options)
  .finally(() => {
    root.unmount();
    window.close();
  });
