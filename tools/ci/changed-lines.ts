import path from 'node:path';

/** How often each line of code ran, by file (its path in the repository) and line number. */
export type LineHits = Map<string, Map<number, number>>;

/** Reads the `SF` and `DA` records of an lcov file. */
export function lineHits(lcov: string, root: string): LineHits {
  const files: LineHits = new Map();
  let lines = new Map<number, number>();
  for (const record of lcov.split('\n')) {
    if (record.startsWith('SF:')) {
      lines = new Map();
      files.set(path.relative(root, path.resolve(root, record.slice(3).trim())), lines);
    } else if (record.startsWith('DA:')) {
      const [line, count] = record.slice(3).split(',').map(Number);
      if (line !== undefined && count !== undefined) lines.set(line, count);
    }
  }
  return files;
}

/** The added and changed lines of each file in the output of `git diff --unified=0`. */
export function changedLines(diff: string): Map<string, number[]> {
  const files = new Map<string, number[]>();
  let lines: number[] = [];
  // Lines of the current hunk still to come: an added line can itself begin with `++ b/`.
  let left = 0;
  for (const text of diff.split('\n')) {
    if (left > 0) {
      left -= 1;
      continue;
    }
    if (text.startsWith('+++ b/')) {
      lines = [];
      files.set(text.slice(6), lines);
      continue;
    }
    const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(text);
    if (hunk === null) continue;
    const removed = Number(hunk[1] ?? 1);
    const start = Number(hunk[2]);
    const added = Number(hunk[3] ?? 1);
    for (let n = start; n < start + added; n += 1) lines.push(n);
    left = removed + added;
  }
  return files;
}

/** Lines that hold no code (types, comments, blank) have no count, and do not count here. */
export function coverageReport(
  hits: LineHits,
  changed: Map<string, number[]>,
): { text: string; percent: number } {
  let total = 0;
  let covered = 0;
  const missed: string[] = [];
  for (const [file, lines] of changed) {
    const counts = lines.flatMap((line) => {
      const count = hits.get(file)?.get(line);
      return count === undefined ? [] : [{ line, count }];
    });
    const never = counts.filter(({ count }) => count === 0).map(({ line }) => line);
    total += counts.length;
    covered += counts.length - never.length;
    if (never.length > 0) missed.push(`- ${file}: ${never.join(', ')}`);
  }
  if (total === 0) return { text: 'No line of code changed.', percent: 100 };
  const percent = (covered / total) * 100;
  const head = `${covered} of ${total} changed lines ran in a test (${percent.toFixed(1)}%).`;
  return {
    text: [head, ...(missed.length > 0 ? ['Not run:', ...missed] : [])].join('\n'),
    percent,
  };
}
