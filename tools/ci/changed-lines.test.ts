import { expect, it } from 'vitest';
import { changedLines, coverageReport, lineHits } from './changed-lines.ts';

const DIFF = `diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -3 +3,2 @@ context
-old
+++ b/not-a-file
+new
@@ -9,2 +10,0 @@
-gone
-gone
diff --git a/src/b.ts b/src/b.ts
--- /dev/null
+++ b/src/b.ts
@@ -0,0 +1 @@
+one
diff --git a/src/c.ts b/src/c.ts
--- a/src/c.ts
+++ /dev/null
@@ -1 +0,0 @@
-one
`;

it('finds the added lines of each file', () => {
  expect([...changedLines(DIFF)]).toEqual([
    ['src/a.ts', [3, 4]],
    ['src/b.ts', [1]],
  ]);
});

it('counts only changed lines that hold code', () => {
  const lcov =
    'SF:/repo/src/a.ts\nDA:3,2\nDA:4,0\nDA:5,0\nend_of_record\nSF:src/b.ts\nend_of_record';
  const report = coverageReport(lineHits(lcov, '/repo'), changedLines(DIFF));
  expect(report.percent).toBe(50);
  expect(report.text).toContain('- src/a.ts: 4');
});

it('passes a change with no code in it', () => {
  expect(coverageReport(new Map(), changedLines(DIFF)).percent).toBe(100);
});
