import { execFileSync } from 'child_process';
import fs from 'fs';

import config from '../../../forge.config';
import helper from '../../../scripts/build-win-deelevate-helper';

jest.mock('module', () => ({ ...jest.requireActual('module'), createRequire: () => jest.fn() }));
jest.mock('child_process', () => ({
  ...jest.requireActual('child_process'),
  execFileSync: jest.fn(),
}));
jest.mock('../../../config/webpack.main.config', () => ({}));
jest.mock('../../../config/webpack.renderer.config', () => ({}));
jest.mock('@electron-forge/maker-deb', () => ({ MakerDeb: jest.fn() }));
jest.mock('@electron-forge/maker-dmg', () => ({ MakerDMG: jest.fn() }));
jest.mock('@electron-forge/maker-squirrel', () => ({ MakerSquirrel: jest.fn() }));
jest.mock('@electron-forge/maker-zip', () => ({ MakerZIP: jest.fn() }));
jest.mock('@electron-forge/plugin-auto-unpack-natives', () => ({
  AutoUnpackNativesPlugin: jest.fn(),
}));
jest.mock('@electron-forge/plugin-fuses', () => ({ FusesPlugin: jest.fn() }));
jest.mock('@electron-forge/plugin-webpack', () => ({ WebpackPlugin: jest.fn() }));
jest.mock('@electron/fuses', () => ({ FuseV1Options: {}, FuseVersion: {} }));

const platform = process.platform;
afterEach(() => {
  Object.defineProperty(process, 'platform', { value: platform });
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

function validPe() {
  const bytes = Buffer.alloc(256);
  bytes.write('MZ');
  bytes.writeUInt32LE(128, 0x3c);
  bytes.write('PE\0\0', 128);
  return bytes;
}

it('validates the DOS header, e_lfanew and complete PE signature', () => {
  const bytes = validPe();
  const read = jest.spyOn(fs, 'readFileSync').mockReturnValue(bytes);
  const valid = () => helper.validatePeHeader('test.exe');
  expect(valid()).toBe(true);
  bytes[0] = 0;
  expect(valid()).toBe(false);
  read.mockReturnValue(validPe().subarray(0, 64));
  expect(valid()).toBe(false);
  const badOffset = validPe();
  badOffset.writeUInt32LE(253, 0x3c);
  read.mockReturnValue(badOffset);
  expect(valid()).toBe(false);
  const badSignature = validPe();
  badSignature[131] = 1;
  read.mockReturnValue(badSignature);
  expect(valid()).toBe(false);
});

it('rebuilds on truncation, payload corruption, invalid stamp or changed input', () => {
  let output = validPe();
  let stamp = '';
  let source = 'initial';
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(fs, 'existsSync').mockReturnValue(true);
  jest.spyOn(fs, 'mkdirSync').mockReturnValue(undefined);
  jest.spyOn(fs, 'readFileSync').mockImplementation((file) => {
    if (file === helper.HELPER_OUTPUT_PATH) return output;
    return String(file).endsWith('.build-stamp') ? stamp : Buffer.from(source);
  });
  jest.spyOn(fs, 'writeFileSync').mockImplementation((_, data) => {
    stamp = String(data);
  });
  jest.mocked(execFileSync).mockImplementation(() => {
    output = validPe();
    return Buffer.alloc(0);
  });
  helper.buildWinDeelevateHelper();
  helper.buildWinDeelevateHelper();
  expect(execFileSync).toHaveBeenCalledTimes(1);
  output = output.subarray(0, 64);
  helper.buildWinDeelevateHelper();
  expect(execFileSync).toHaveBeenCalledTimes(2);
  output[200] ^= 1;
  helper.buildWinDeelevateHelper();
  expect(execFileSync).toHaveBeenCalledTimes(3);
  stamp = 'broken';
  helper.buildWinDeelevateHelper();
  expect(execFileSync).toHaveBeenCalledTimes(4);
  source = 'updated';
  helper.buildWinDeelevateHelper();
  expect(execFileSync).toHaveBeenCalledTimes(5);
});

function icon(file: string) {
  if (file.endsWith('.ico')) return Buffer.from([0, 0, 1, 0, 1, 0]);
  if (file.endsWith('.icns')) return Buffer.from('icns0000');
  const bytes = Buffer.alloc(24);
  bytes.write('89504e470d0a1a0a', 'hex');
  const size = file.endsWith('Template.png') ? 16 : 1024;
  bytes.writeUInt32BE(size, 16);
  bytes.writeUInt32BE(size, 20);
  return bytes;
}

it.each([
  ['win32', 'win32', true],
  ['linux', 'win32', false],
  ['win32', 'darwin', false],
  ['win32', 'linux', false],
] as const)('generateAssets on %s targeting %s is idempotent', async (host, target, include) => {
  Object.defineProperty(process, 'platform', { value: host });
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(fs, 'existsSync').mockReturnValue(true);
  jest.spyOn(fs, 'readFileSync').mockImplementation((file) => icon(String(file)));
  const build = jest.spyOn(helper, 'buildWinDeelevateHelper').mockImplementation(() => {});
  const validate = jest.spyOn(helper, 'validatePeHeader').mockReturnValue(true);
  const resource = helper.HELPER_RELATIVE_PATH;
  const forge = { packagerConfig: { extraResource: ['other', resource] } };
  for (let i = 0; i < 2; i++) {
    const generate = config.hooks!.generateAssets!;
    await generate(forge as Parameters<typeof generate>[0], target, 'x64');
    expect(forge.packagerConfig.extraResource).toEqual(include ? ['other', resource] : ['other']);
  }
  expect(build).toHaveBeenCalledTimes(include ? 2 : 0);
  expect(validate).toHaveBeenCalledTimes(include ? 2 : 0);
});
