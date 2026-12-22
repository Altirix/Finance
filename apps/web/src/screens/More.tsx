import { api, problemText } from '../api/client';
import { forecastQuery, queryClient, saversQuery, sessionQuery } from '../api/queries';
import { ActionRow, NavRow, RowGroup } from '../components/Card';
import {
  CalendarIcon,
  DownloadIcon,
  LinkIcon,
  MoonIcon,
  ReceiptIcon,
  SignOutIcon,
  SunIcon,
  WalletIcon,
} from '../components/icons';
import { today } from '../components/dates';
import { downloadFile } from '../components/download';
import { Notice } from '../components/Notice';
import { Screen } from '../components/Screen';
import { useTask } from '../components/useTask';
import { toggleTheme, useTheme } from '../features/theme/theme';

export function More() {
  const dark = useTheme() === 'dark';
  const signOut = useTask(problemText);
  const exporting = useTask(problemText);
  return (
    <Screen title="More">
      <div className="stack">
        <RowGroup id="tools" heading="Tools">
          <li>
            <NavRow
              to="/more/spending"
              Icon={WalletIcon}
              label="Spending"
              sub="What your bank accounts paid, by category"
            />
          </li>
          <li>
            <NavRow
              to="/more/bills"
              Icon={ReceiptIcon}
              label="Bills"
              sub="What is due, and what is left after it"
            />
          </li>
          <li>
            <NavRow
              to="/more/savers"
              Icon={CalendarIcon}
              label="Regular savers"
              sub="What to pay in each month for the most interest"
            />
          </li>
        </RowGroup>
        <RowGroup id="data" heading="Data">
          <li>
            <NavRow
              to="/more/connections"
              Icon={LinkIcon}
              label="Connections"
              sub="Accounts read for you every day"
            />
          </li>
          <li>
            <ActionRow
              Icon={DownloadIcon}
              End={null}
              label="Export all data"
              sub={
                exporting.busy ? 'Preparing the file' : 'CSV files for a spreadsheet, in one zip'
              }
              disabled={exporting.busy}
              onClick={() =>
                exporting.run(async () =>
                  downloadFile(await api.exportAll(), `finance-${today()}.zip`),
                )
              }
            />
          </li>
        </RowGroup>
        <RowGroup id="app" heading="App">
          <li>
            <ActionRow
              Icon={dark ? SunIcon : MoonIcon}
              End={null}
              label={dark ? 'Use the light theme' : 'Use the dark theme'}
              onClick={toggleTheme}
            />
          </li>
          <li>
            <ActionRow
              Icon={SignOutIcon}
              End={null}
              label="Sign out"
              disabled={signOut.busy}
              onClick={() =>
                signOut.run(async () => {
                  await api.signOut();
                  // Nothing of the accounts stays in this tab's memory.
                  queryClient.removeQueries({ queryKey: ['accounts'] });
                  queryClient.removeQueries({ queryKey: ['connections'] });
                  queryClient.removeQueries({ queryKey: saversQuery.queryKey });
                  queryClient.removeQueries({ queryKey: forecastQuery.queryKey });
                  queryClient.setQueryData(
                    sessionQuery.queryKey,
                    (session) => session && { ...session, signedIn: false },
                  );
                })
              }
            />
          </li>
        </RowGroup>
        <Notice tone="error" role="alert">
          {exporting.problem ?? signOut.problem}
        </Notice>
      </div>
    </Screen>
  );
}
