import { describe, expect, it } from 'vitest';
import { makeLog } from '../src/log';
import { safeErrorLabel } from '../src/security/safe-error';

describe('makeLog', () => {
  it('writes lines at its level and above', () => {
    const lines: string[] = [];
    const log = makeLog('warn', (line) => lines.push(line));
    log('info', 'quiet');
    log('warn', 'first');
    log('error', 'second');
    expect(lines.map((line) => JSON.parse(line) as unknown)).toEqual([
      { level: 'warn', msg: 'first' },
      { level: 'error', msg: 'second' },
    ]);
  });

  it('writes nothing when silent', () => {
    const lines: string[] = [];
    makeLog('silent', (line) => lines.push(line))('error', 'nothing');
    expect(lines).toEqual([]);
  });
});

describe('safeErrorLabel', () => {
  it('keeps the message out, because it can hold amounts and names', () => {
    const cause = Object.assign(new Error('Key (name)=(Sample ISA)'), { code: '23505' });
    expect(safeErrorLabel(new TypeError('Sample ISA', { cause }))).toBe('TypeError 23505');
    expect(safeErrorLabel(new Error('Sample ISA'))).toBe('Error');
  });

  it('keeps out a name or a code that is not one', () => {
    const err = Object.assign(new Error('x'), { name: 'Sample ISA £100', code: 'Sample ISA' });
    expect(safeErrorLabel(err)).toBe('Error');
    expect(safeErrorLabel('Sample ISA')).toBe('Error');
  });
});
