import { describe, expect, it } from 'vitest';
import {
  incomeTax,
  LUMP_SUM_ALLOWANCE,
  monthlySteps,
  pensionNeeded,
  taxedShare,
  taxSteps,
} from '../src/index';

const UK = taxSteps(false, 0);
const SCOTLAND = taxSteps(true, 0);

describe('income tax', () => {
  it('goes through every band', () => {
    expect(incomeTax(0, UK)).toBe(0);
    expect(incomeTax(12_570_00, UK)).toBe(0);
    expect(incomeTax(22_570_00, UK)).toBeCloseTo(2_000_00);
    expect(incomeTax(50_270_00, UK)).toBeCloseTo(7_540_00);
    expect(incomeTax(100_000_00, UK)).toBeCloseTo(27_432_00);
    // The Personal Allowance is gone: 40% of it comes on top of 40% of the income.
    expect(incomeTax(125_140_00, UK)).toBeCloseTo(42_516_00);
    expect(incomeTax(150_000_00, UK)).toBeCloseTo(53_703_00);
  });

  it('has other bands in Scotland', () => {
    expect(incomeTax(16_537_00, SCOTLAND)).toBeCloseTo(753_73);
    expect(incomeTax(43_662_00, SCOTLAND)).toBeCloseTo(6_320_09);
    expect(incomeTax(150_000_00, SCOTLAND)).toBeCloseTo(59_634_35);
  });

  it('takes a month as a twelfth of a year', () => {
    expect(incomeTax(150_000_00 / 12, monthlySteps(UK))).toBeCloseTo(53_703_00 / 12);
  });

  it('starts lower in today\u2019s money the longer the bands are frozen', () => {
    expect(taxSteps(false, 24)[0]?.from).toBeCloseTo(12_570_00 / 1.02 ** 2);
    expect(taxSteps(false, 24)[0]?.rate).toBe(0.2);
    expect(taxSteps(false, -24)).toEqual(UK);
  });
});

describe('what has to come out of a pension', () => {
  it('has a quarter free of tax until the allowance is used', () => {
    expect(taxedShare(1)).toBe(0.75);
    expect(taxedShare(0)).toBe(1);
    // 25,277.65, of which 18,958.24 is taxed: 1,277.65 of tax.
    expect(pensionNeeded(24_000_00, 0, LUMP_SUM_ALLOWANCE, UK)).toBeCloseTo(25_277_64.7, 0);
    expect(pensionNeeded(24_000_00, 0, 0, UK)).toBeCloseTo(26_857_50);
  });

  it('needs no more than is spent while there is no tax', () => {
    expect(pensionNeeded(0, 0, 0, UK)).toBe(0);
    expect(pensionNeeded(0, 60_000_00, 0, UK)).toBe(0);
    expect(pensionNeeded(12_000_00, 0, 0, UK)).toBe(12_000_00);
    expect(pensionNeeded(16_000_00, 0, 1, UK)).toBe(16_000_00);
  });

  it('comes on top of other income, in the bands that it reaches', () => {
    expect(pensionNeeded(8_000_00, 12_570_00, 0, UK)).toBeCloseTo(10_000_00);
    expect(pensionNeeded(6_000_00, 60_000_00, 0, UK)).toBeCloseTo(10_000_00);
  });

  it.each([UK, SCOTLAND])('leaves what was asked for after the tax', (...steps) => {
    for (const other of [0, 12_547_60, 55_000_00]) {
      for (const net of [9_000_00, 30_000_00, 70_000_00, 160_000_00]) {
        for (const left of [0, 1]) {
          const out = pensionNeeded(net, other, left, steps);
          const tax = incomeTax(other + out * taxedShare(left), steps) - incomeTax(other, steps);
          expect(out - tax).toBeCloseTo(net, 2);
        }
      }
    }
  });
});
