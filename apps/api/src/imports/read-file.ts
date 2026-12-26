import { institutionName, londonDay } from '@finance/core';
import { readCsv } from '../providers/csv';
import { FILE_READERS } from '../providers/registry';
import { FileProblem, type FileContent, type FileReader } from '../providers/types';

export interface ImportFile {
  name: string;
  bytes: Uint8Array;
}

export interface ReadFile extends FileContent {
  name: string;
  reader: FileReader;
}

/** Finds the reader of a file by its columns and reads it. Problems name the file. */
export function readImportFile(file: ImportFile, institution: string): ReadFile {
  try {
    // "PK" starts a zip, which is what an .xlsx is.
    if (file.bytes[0] === 0x50 && file.bytes[1] === 0x4b) {
      throw new FileProblem('This is an Excel file. Export it as CSV.');
    }
    const table = readCsv(file.bytes);
    const reader = FILE_READERS.find((r) => r.columns.every((c) => table.columns.includes(c)));
    if (reader === undefined) {
      const kinds = FILE_READERS.map((r) => r.kind).join(', ');
      throw new FileProblem(`The columns are not those of a known file (${kinds}).`);
    }
    if (reader.provider !== institution) {
      throw new FileProblem(
        `This is a file of the kind ${reader.kind}, but the account is at ${institutionName(institution)}.`,
      );
    }
    return { name: file.name, reader, ...reader.read(table.rows) };
  } catch (error) {
    if (!(error instanceof FileProblem)) throw error;
    const line = error.line === undefined ? '' : ` (line ${error.line})`;
    throw new FileProblem(`${file.name}${line}: ${error.message}`, error.line);
  }
}

/** The first and last day a file has something on. */
export function daysOf({ data }: FileContent): { from: string | null; to: string | null } {
  const days = [
    ...(data.orders ?? []).map((o) => londonDay(o.executedAt)),
    ...(data.shareMoves ?? []).map((m) => m.date),
    ...(data.cashFlows ?? []).map((f) => f.date),
    ...(data.cashBalances ?? []).map((b) => b.date),
  ].sort();
  return { from: days[0] ?? null, to: days.at(-1) ?? null };
}
