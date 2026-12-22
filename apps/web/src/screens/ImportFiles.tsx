import { MAX_IMPORT_BYTES, MAX_IMPORT_FILES, type ImportReport } from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, problemText } from '../api/client';
import { accountQuery, accountsChanged } from '../api/queries';
import { useNavigate, useParams } from '../app/router';
import { Card, FileRow, Row, Rows } from '../components/Card';
import { dayText } from '../components/dates';
import { Notice } from '../components/Notice';
import { useTitleId } from '../components/HeaderSlot';
import { PageHeader } from '../components/PageHeader';
import { useTask } from '../components/useTask';
import { LoadProblem, Skeleton } from './parts';

/** Where the person finds the files, by provider. */
const WHERE: Readonly<Record<string, string>> = {
  ajbell:
    'At AJ Bell, open History and download two CSV files for the same dates: the transaction history and the cash statement.',
  investengine:
    'At InvestEngine, open Reports, make a Trading statement for one portfolio and download it as CSV.',
};

const ROWS_SHOWN = 8;

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString('en-GB')} ${count === 1 ? one : many}`;

export function ImportFiles() {
  const titleId = useTitleId();
  const { accountId = '' } = useParams<'accountId'>();
  const detail = useQuery(accountQuery(accountId));
  return (
    <section aria-labelledby={titleId}>
      <PageHeader title="Import files" backTo={`/accounts/${accountId}`} />
      {detail.data !== undefined ? (
        <ImportView
          accountId={accountId}
          where={
            WHERE[detail.data.account.institution] ?? 'Files can come from AJ Bell or InvestEngine.'
          }
        />
      ) : detail.isError ? (
        <LoadProblem error={detail.error} onRetry={() => void detail.refetch()} />
      ) : (
        <Skeleton />
      )}
    </section>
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
  const [all, setAll] = useState(false);
  const { orders, cashFlows, holdings, incomplete } = report;
  const skipped = report.files.flatMap((file) =>
    file.skipped.map((row) => ({ ...row, file: file.name })),
  );
  const shown = all ? holdings : holdings.slice(0, ROWS_SHOWN);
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
          <Row label="Orders" sub={knownText(orders.known)}>
            <span className="text-amount">{orders.added} new</span>
          </Row>
          <Row
            label="Payments and fees"
            sub={
              cashFlows.typed === 0
                ? knownText(cashFlows.known)
                : `${cashFlows.typed} you typed in already`
            }
          >
            <span className="text-amount">{cashFlows.added} new</span>
          </Row>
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
          <Rows>
            {shown.map((holding) => (
              <Row key={holding.name} label={holding.name}>
                <span className="text-amount">{holding.quantity}</span>
              </Row>
            ))}
          </Rows>
          {shown.length === holdings.length ? null : (
            <button type="button" className="button button--ghost" onClick={() => setAll(true)}>
              Show all {holdings.length}
            </button>
          )}
        </Card>
      )}
    </>
  );
}

const knownText = (known: number) =>
  known === 0 ? undefined : `${known.toLocaleString('en-GB')} already here`;
