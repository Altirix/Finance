import { MAX_IMPORT_BYTES, MAX_IMPORT_FILES, type ImportReport } from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, problemText } from '../api/client';
import { accountQuery, accountsChanged } from '../api/queries';
import { useNavigate, useParams } from '../app/router';
import { Card, FileRow, Row, Rows } from '../components/Card';
import { dayText } from '../components/dates';
import { Loaded } from '../components/Loaded';
import { LongRows } from '../components/LongRows';
import { formatQuantity } from '../components/money';
import { Notice } from '../components/Notice';
import { Screen } from '../components/Screen';
import { useTask } from '../components/useTask';
import { plural } from '../components/words';

/** Where the person finds the files, by provider. */
const WHERE: Readonly<Record<string, string>> = {
  ajbell:
    'At AJ Bell, open History and download two CSV files for the same dates: the transaction history and the cash statement.',
  investengine:
    'At InvestEngine, open Reports, make a Trading statement for one portfolio and download it as CSV.',
  freetrade:
    'In the Freetrade app, open Activity, choose to export it, and pick All activity. Export each account on its own.',
};

/** True when Finance can read the files that this provider gives. */
export const givesFiles = (institution: string): boolean => Object.hasOwn(WHERE, institution);

const ROWS_SHOWN = 8;

export function ImportFiles() {
  const { accountId = '' } = useParams<'accountId'>();
  const detail = useQuery(accountQuery(accountId));
  return (
    <Screen title="Import files" backTo={`/accounts/${accountId}`}>
      <Loaded query={detail}>
        {(data) => (
          <ImportView
            accountId={accountId}
            where={
              WHERE[data.account.institution] ??
              'Files can come from AJ Bell, InvestEngine or Freetrade.'
            }
          />
        )}
      </Loaded>
    </Screen>
  );
}

const added = (report: ImportReport) => report.orders.added + report.cashFlows.added;

function ImportView({ accountId, where }: { accountId: string; where: string }) {
  const navigate = useNavigate();
  const [files, setFiles] = useState<File[]>([]);
  const [report, setReport] = useState<ImportReport | null>(null);
  const check = useTask(problemText);
  const save = useTask(problemText);
  const busy = check.busy || save.busy;

  const pick = (picked: File[]) => {
    setFiles(picked);
    setReport(null);
    save.reset();
    if (picked.length > MAX_IMPORT_FILES) {
      check.fail(`Choose at most ${MAX_IMPORT_FILES} files at once.`);
      return;
    }
    if (picked.reduce((sum, file) => sum + file.size, 0) > MAX_IMPORT_BYTES) {
      check.fail('The files are larger than 5 MB together. Import them in parts.');
      return;
    }
    check.run(async () => setReport(await api.importFiles(accountId, picked, true)));
  };

  const run = () =>
    save.run(async () => {
      const done = await api.importFiles(accountId, files, false);
      await accountsChanged();
      await navigate(`/accounts/${accountId}`, {
        replace: true,
        state: {
          notice: `Imported ${plural(done.orders.added, 'order')} and ${plural(done.cashFlows.added, 'payment')}.`,
        },
      });
    });

  return (
    <div className="stack">
      <Card id="files" title="Files">
        <Rows>
          <FileRow
            id="import-files"
            label="CSV files"
            sub={where}
            value={files.length === 0 ? 'Choose' : plural(files.length, 'file')}
            accept=".csv,text/csv"
            disabled={busy}
            onFiles={pick}
          />
        </Rows>
      </Card>
      <Notice role="status">{check.busy && 'Reading the files'}</Notice>
      <Notice tone="error" role="alert">
        {check.problem}
      </Notice>
      {report === null ? null : (
        <>
          <Report report={report} />
          <Notice tone="error" role="alert">
            {save.problem}
          </Notice>
          <button type="button" className="button button--block" disabled={busy} onClick={run}>
            {save.busy ? 'Importing' : added(report) === 0 ? 'Import again' : 'Import'}
          </button>
        </>
      )}
    </div>
  );
}

function Report({ report }: { report: ImportReport }) {
  const { orders, cashFlows, holdings, incomplete } = report;
  const skipped = report.files.flatMap((file) =>
    file.skipped.map((row) => ({ ...row, file: file.name })),
  );
  return (
    <>
      <Card id="found" title="Found">
        <Rows>
          {report.files.map((file, i) => (
            <Row
              key={i}
              label={file.kind}
              sub={
                file.from === null || file.to === null
                  ? 'Nothing in it'
                  : `${dayText(file.from)} to ${dayText(file.to)}`
              }
            />
          ))}
          <Row label="Orders" sub={knownText(orders.known)} value={<>{orders.added} new</>} />
          <Row
            label="Payments and fees"
            sub={
              cashFlows.typed === 0
                ? knownText(cashFlows.known)
                : `${cashFlows.typed} you typed in already`
            }
            value={<>{cashFlows.added} new</>}
          />
        </Rows>
      </Card>
      {added(report) === 0 ? <Notice>Everything in these files is already here.</Notice> : null}
      {incomplete.length === 0 ? null : (
        <Notice tone="warning">
          More was sold than bought: {incomplete.join(', ')}. Add files from before these dates, or
          the account gets no daily value.
        </Notice>
      )}
      {skipped.length === 0 ? null : (
        <Card id="skipped" title="Left out" count={plural(skipped.length, 'row')}>
          <Rows>
            {skipped.slice(0, ROWS_SHOWN).map((row) => (
              <Row
                key={`${row.file}:${row.line}`}
                label={row.text === '' ? 'Empty row' : row.text}
                sub={`Line ${row.line} of ${row.file}. The app does not know this kind of row.`}
              />
            ))}
          </Rows>
        </Card>
      )}
      {holdings.length === 0 ? null : (
        <Card id="held" title="Held after this import">
          <LongRows items={holdings} limit={ROWS_SHOWN}>
            {(holding) => (
              <Row
                key={holding.name}
                label={holding.name}
                value={formatQuantity(holding.quantity)}
              />
            )}
          </LongRows>
        </Card>
      )}
    </>
  );
}

const knownText = (known: number) =>
  known === 0 ? undefined : `${known.toLocaleString('en-GB')} already here`;
