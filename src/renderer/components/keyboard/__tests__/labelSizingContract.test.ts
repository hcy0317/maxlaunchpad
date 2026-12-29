import { readFileSync } from 'node:fs';
import path from 'node:path';

function readProjectFile(...segments: string[]): string {
  return readFileSync(path.join(process.cwd(), ...segments), 'utf8').replace(/\r\n/g, '\n');
}

describe('keyboard label sizing contract', () => {
  it('does not size individual key or tab labels from their text length', () => {
    const keyButton = readProjectFile('src', 'renderer', 'components', 'keyboard', 'KeyButton.tsx');
    const numButton = readProjectFile('src', 'renderer', 'components', 'keyboard', 'NumButton.tsx');

    expect(keyButton).not.toContain('getKeyButtonLabelStyle');
    expect(keyButton).not.toContain('--key-btn-label-font-size');
    expect(numButton).not.toContain('getTabButtonLabelStyle');
    expect(numButton).not.toContain('--tab-btn-label-font-size');
  });

  it('keeps tab label sizing larger than key label sizing in the base stylesheet', () => {
    const css = readProjectFile('src', 'renderer', 'styles', 'global.css');

    expect(css).toContain('--key-button-label-font-size: clamp(11.5px, 10.2cqw, 13px);');
    expect(css).toContain('--tab-button-label-font-size: clamp(13.5px, 12.2cqw, 14.5px);');
  });

  it('keeps corner key indices crisp and tab numbers cleanly aligned with tab labels', () => {
    const css = readProjectFile('src', 'renderer', 'styles', 'global.css');

    expect(css).toContain(`.key-btn-key {
  position: absolute;
  top: 7px;
  left: 9px;`);
    expect(css).toContain(`.num-key-number {
  flex: 0 0 auto;`);
    expect(css).toContain('align-items: center;');
  });

  it('moves and scales button content for icon-only and text-only hidden states', () => {
    const css = readProjectFile('src', 'renderer', 'styles', 'global.css');

    expect(css).toContain('.key-btn.text-only .key-btn-text-slot {');
    expect(css).toContain('transform: translateY(-50%) scale(1.1);');
    expect(css).toContain('.key-btn.icon-only .key-btn-icon-slot {');
    expect(css).toContain('transform: translateY(-50%) scale(1.16);');
  });
});
