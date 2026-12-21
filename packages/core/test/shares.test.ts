import { describe, expect, it } from 'vitest';
import { sharesOf } from '../src/index';

describe('sharesOf', () => {
  it('always adds up to 100', () => {
    expect(sharesOf([1, 1, 1])).toEqual([34, 33, 33]);
    expect(sharesOf([1_234_567, 2_345_000, 125_000])).toEqual([33, 63, 4]);
  });

  it('gives a tiny amount 0, not a share it does not have', () => {
    expect(sharesOf([1, 1_000_000])).toEqual([0, 100]);
  });

  it('leaves out an overdraft and an empty account', () => {
    expect(sharesOf([-500, 300, 0, 100])).toEqual([null, 75, null, 25]);
    expect(sharesOf([0, -1])).toEqual([null, null]);
    expect(sharesOf([])).toEqual([]);
  });
});
