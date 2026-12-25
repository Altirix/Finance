/** The parts that count of three reports: Vitest's coverage, Stryker's and Lighthouse's. */
export type CoverageSummary = { total: { lines: { pct: number } } };
export type MutationReport = { files: Record<string, { mutants: { status: string }[] }> };
export type LighthouseRun = { isRepresentativeRun: boolean; summary: Record<string, number> };

/** What shields.io draws a badge from: https://shields.io/badges/endpoint-badge */
export type Badge = { schemaVersion: 1; label: string; message: string; color: string };

/** Bright green from `good`, yellow from `fair`, red below it. Rounded down: 99.96 is not 100. */
function badge(label: string, percent: number, good: number, fair: number): Badge {
  if (!Number.isFinite(percent)) throw new Error(`The report has no score for ${label}`);
  // A Lighthouse score of 0.57 is 56.99999999999999 as a percent.
  const tenths = Math.floor(Number((percent * 10).toFixed(6)));
  const color = percent >= good ? 'brightgreen' : percent >= fair ? 'yellow' : 'red';
  return { schemaVersion: 1, label, message: `${tenths / 10}%`, color };
}

/** Faults that the tests caught, of all that ran or that no test reached: as Stryker counts. */
function mutationPercent(report: MutationReport): number {
  const statuses = Object.values(report.files).flatMap((f) => f.mutants.map((m) => m.status));
  const count = (...wanted: string[]) => statuses.filter((s) => wanted.includes(s)).length;
  const caught = count('Killed', 'Timeout');
  return (caught / (caught + count('Survived', 'NoCoverage'))) * 100;
}

/** The lowest score of the screens. Each screen has the score of its median run. */
function lighthousePercent(runs: LighthouseRun[], category: string): number {
  const medians = runs.filter((run) => run.isRepresentativeRun);
  return Math.min(...medians.map((run) => (run.summary[category] ?? NaN) * 100));
}

/** Every badge, by the name of its file. */
export function badges(reports: {
  coverage: CoverageSummary;
  mutation: MutationReport;
  lighthouse: LighthouseRun[];
}): Record<string, Badge> {
  const { coverage, mutation, lighthouse } = reports;
  return {
    coverage: badge('coverage', coverage.total.lines.pct, 90, 70),
    mutation: badge('mutation score', mutationPercent(mutation), 90, 80),
    'lighthouse-performance': badge(
      'lighthouse performance',
      lighthousePercent(lighthouse, 'performance'),
      90,
      75,
    ),
    'lighthouse-accessibility': badge(
      'lighthouse accessibility',
      lighthousePercent(lighthouse, 'accessibility'),
      95,
      90,
    ),
  };
}
