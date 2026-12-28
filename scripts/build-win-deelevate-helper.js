/* eslint-disable @typescript-eslint/no-require-imports -- Standalone CommonJS build script. */
const { execFileSync } = require('child_process');
const { createHash } = require('crypto');
const fs = require('fs');
const path = require('path');
/* eslint-enable @typescript-eslint/no-require-imports */

const HELPER_RELATIVE_PATH = './out/win-helper/win-deelevate-launcher.exe';
const HELPER_OUTPUT_PATH = path.resolve(__dirname, '..', HELPER_RELATIVE_PATH);
const source = path.join(__dirname, 'win-deelevate-launcher', 'Program.cs');
const stamp = path.join(path.dirname(HELPER_OUTPUT_PATH), '.build-stamp');

function validatePeHeader(filePath) {
  const bytes = fs.readFileSync(filePath);
  if (bytes.length < 64 || bytes[0] !== 0x4d || bytes[1] !== 0x5a) return false;
  const peOffset = bytes.readUInt32LE(0x3c);
  return peOffset >= 64 && peOffset + 4 <= bytes.length && bytes.readUInt32LE(peOffset) === 0x4550;
}

function outputHash() {
  return createHash('sha256').update(fs.readFileSync(HELPER_OUTPUT_PATH)).digest('hex');
}

function isCurrent(inputHash) {
  if (!fs.existsSync(HELPER_OUTPUT_PATH) || !fs.existsSync(stamp)) return false;
  let saved;
  try {
    saved = JSON.parse(fs.readFileSync(stamp, 'utf8'));
  } catch {
    return false;
  }
  return (
    saved?.inputHash === inputHash &&
    validatePeHeader(HELPER_OUTPUT_PATH) &&
    saved.outputHash === outputHash()
  );
}

function buildWinDeelevateHelper() {
  const flags = [
    '/nologo',
    '/target:winexe',
    '/platform:anycpu',
    '/optimize+',
    '/utf8output',
    '/reference:System.dll',
    '/reference:System.Runtime.Serialization.dll',
    '/reference:System.Xml.dll',
    `/out:${HELPER_OUTPUT_PATH}`,
    source,
  ];
  const inputHash = createHash('sha256')
    .update(fs.readFileSync(source))
    .update(JSON.stringify(flags))
    .digest('hex');
  if (isCurrent(inputHash)) {
    console.log('Windows de-elevation helper is up to date; skipping compilation');
    return;
  }

  const compiler = ['Framework64', 'Framework']
    .map((dir) =>
      path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', dir, 'v4.0.30319', 'csc.exe'),
    )
    .find(fs.existsSync);
  if (!compiler) throw new Error('Missing .NET Framework 4.x C# compiler');
  fs.mkdirSync(path.dirname(HELPER_OUTPUT_PATH), { recursive: true });
  execFileSync(compiler, flags, { stdio: 'inherit', windowsHide: true });
  if (!validatePeHeader(HELPER_OUTPUT_PATH)) throw new Error('Invalid helper executable');
  fs.writeFileSync(stamp, JSON.stringify({ inputHash, outputHash: outputHash() }));
  console.log(`Built ${HELPER_OUTPUT_PATH}`);
}

module.exports = {
  buildWinDeelevateHelper,
  HELPER_OUTPUT_PATH,
  HELPER_RELATIVE_PATH,
  validatePeHeader,
};
if (require.main === module) buildWinDeelevateHelper();
