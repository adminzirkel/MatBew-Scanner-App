import { describe, expect, it } from 'vitest';
import { KeyboardScanDetector, type KeyAction } from './keyboardScan';

function typeText(d: KeyboardScanDetector, text: string, start: number, gap: number, end?: 'Enter'): KeyAction[] {
  const actions: KeyAction[] = [];
  let t = start;
  for (const c of text) {
    actions.push(d.key(c, t));
    t += gap;
  }
  if (end) actions.push(d.key(end, t));
  return actions;
}

describe('KeyboardScanDetector', () => {
  it('erkennt einen MatBew-Code sofort, auch ohne Enter', () => {
    const d = new KeyboardScanDetector(40);
    const actions = typeText(d, 'MB1.K7Q2F9XD3A', 0, 5);
    const last = actions.at(-1)!;
    expect(last).toMatchObject({ kind: 'scan', scan: { raw: 'MB1.K7Q2F9XD3A', terminator: null } });
    // das nachfolgende Enter wird verschluckt
    expect(d.key('Enter', 14 * 5 + 20)).toEqual({ kind: 'swallow' });
  });

  it('erkennt fremde Barcodes mit Enter', () => {
    const d = new KeyboardScanDetector(40);
    const actions = typeText(d, '4006381333931', 0, 8, 'Enter');
    expect(actions.at(-1)).toMatchObject({ kind: 'scan', swallow: true, scan: { raw: '4006381333931', terminator: 'Enter' } });
  });

  it('ignoriert menschliches Tippen', () => {
    const d = new KeyboardScanDetector(40);
    const actions = typeText(d, 'Bohrer', 0, 150, 'Enter');
    expect(actions.some((a) => a.kind === 'scan')).toBe(false);
  });

  it('langsamer Modus für Bluetooth-Scanner', () => {
    const fast = new KeyboardScanDetector(40);
    expect(typeText(fast, 'ABC-12345', 0, 80, 'Enter').some((a) => a.kind === 'scan')).toBe(false);
    const slow = new KeyboardScanDetector(110);
    expect(typeText(slow, 'ABC-12345', 0, 80, 'Enter').at(-1)).toMatchObject({ kind: 'scan' });
  });
});
