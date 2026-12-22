import { FileProblem } from './types';

/** One row under the header: its cells by column name, trimmed. `line` counts from 1. */
export interface CsvRow {
  line: number;
  /** The cell of a column; empty when the row or the file does not have it. */
  cell: (column: string) => string;
}

export interface CsvTable {
  columns: readonly string[];
  rows: CsvRow[];
}

const MAX_ROWS = 100_000;

/** UTF-8, or the old Windows encoding a spreadsheet may save in ("£" is then one byte). */
function decode(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** The cells of each line. A quoted cell may hold commas, line breaks and doubled quotes. */
function* records(text: string): Generator<{ line: number; cells: string[] }> {
  const token = /"((?:[^"]|"")*)"|([^",\r\n]*)/y;
  let at = 0;
  let line = 1;
  while (at < text.length) {
    const start = line;
    const cells: string[] = [];
    for (;;) {
      token.lastIndex = at;
      const match = token.exec(text);
      const whole = match?.[0] ?? '';
      at += whole.length;
      line += whole.split('\n').length - 1;
      cells.push(match?.[1]?.replaceAll('""', '"') ?? match?.[2] ?? '');
      if (text[at] !== ',') break;
      at += 1;
    }
    const end = /\r?\n|$/y;
    end.lastIndex = at;
    const ended = end.exec(text);
    if (ended === null) throw new FileProblem('A quote or a line end is out of place.', line);
    at += ended[0].length;
    line += 1;
    yield { line: start, cells };
  }
}

/** Reads a CSV whose first line that is not blank names the columns. */
export function readCsv(bytes: Uint8Array): CsvTable {
  let columns: string[] | null = null;
  const rows: CsvRow[] = [];
  for (const { line, cells } of records(decode(bytes))) {
    const trimmed = cells.map((c) => c.trim());
    if (trimmed.every((c) => c === '')) continue;
    if (columns === null) {
      columns = trimmed;
      continue;
    }
    const names: string[] = columns;
    if (rows.length === MAX_ROWS) throw new FileProblem('The file has too many rows.', line);
    rows.push({ line, cell: (column) => trimmed[names.indexOf(column)] ?? '' });
  }
  if (columns === null) throw new FileProblem('The file is empty.');
  return { columns, rows };
}
