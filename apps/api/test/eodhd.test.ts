import { describe, expect, it } from 'vitest';
import { eodhd } from '../src/prices/eodhd';

const KEY = 'sample-key';

function answering(status: number, body: unknown) {
  const urls: URL[] = [];
  const source = eodhd(KEY, (input) => {
    urls.push(new URL(String(input)));
    return Promise.resolve(Response.json(body, { status }));
  });
  return { source, urls };
}

describe('eodhd', () => {
  it('stores pence as pounds and leaves out days with no price', async () => {
    const { source, urls } = answering(200, [
      { date: '2026-12-01', close: 10_123.5 },
      { date: '2026-12-02', close: null },
      { date: '2026-11-01', close: 1 },
    ]);
    const listing = { code: 'EXWD.LSE', currency: 'GBX' };
    expect(await source.closes(listing, '2026-12-01', '2026-12-05')).toEqual([
      { date: '2026-12-01', price: '101.235', currency: 'GBP' },
    ]);
    expect(urls[0]?.pathname).toBe('/api/eod/EXWD.LSE');
    expect(urls[0]?.searchParams.get('from')).toBe('2026-12-01');
  });

  it('reads search results and drops those with no usable currency', async () => {
    const row = { Code: 'EXWD', Exchange: 'LSE', Name: 'Example World', ISIN: 'IE00EXAMPL12' };
    const { source } = answering(200, [
      { ...row, Currency: 'GBX' },
      { ...row, Currency: 'Unknown' },
    ]);
    expect(await source.search('IE00EXAMPL12')).toEqual([
      { code: 'EXWD.LSE', name: 'Example World', currency: 'GBX', isin: 'IE00EXAMPL12' },
    ]);
  });

  it('finds a UK fund by its ISIN and reads its price in pence', async () => {
    const isin = 'GB00EXAMPL34';
    const fund = { Code: isin, Exchange: 'EUFUND', Name: 'Example Fund Acc', Currency: 'GBX' };
    const [listing] = await answering(200, [{ ...fund, ISIN: isin }]).source.search(isin);
    expect(listing).toMatchObject({ code: `${isin}.EUFUND`, currency: 'GBX', isin });
    const { source, urls } = answering(200, [{ date: '2026-12-01', close: 563.4938 }]);
    expect(
      await source.closes(listing as NonNullable<typeof listing>, '2026-12-01', '2026-12-01'),
    ).toEqual([{ date: '2026-12-01', price: '5.634938', currency: 'GBP' }]);
    expect(urls[0]?.pathname).toBe(`/api/eod/${isin}.EUFUND`);
  });

  it.each([
    [401, 'key_refused'],
    [402, 'limit_reached'],
    [429, 'limit_reached'],
    [500, 'unreachable'],
  ])('names a %i', async (status, problem) => {
    await expect(answering(status, {}).source.search('x')).rejects.toMatchObject({ problem });
  });

  it('never puts the key in an error', async () => {
    const source = eodhd(KEY, (input) => Promise.reject(new Error(String(input))));
    const error = await source.search('x').catch((e: unknown) => e);
    expect(error).toMatchObject({ problem: 'unreachable' });
    expect(JSON.stringify([error, String(error), (error as Error).cause])).not.toContain(KEY);
  });
});
