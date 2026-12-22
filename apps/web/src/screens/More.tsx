import { api, problemText } from '../api/client';
import { forecastQuery, queryClient, saversQuery, sessionQuery } from '../api/queries';
import { Row, RowGroup } from '../components/Card';
import {
  CalendarIcon,
  ChartIcon,
  DownloadIcon,
  HoldingsIcon,
  HourglassIcon,
  LinkIcon,
  MoonIcon,
  OverlapIcon,
  PercentIcon,
  ReceiptIcon,
  SignOutIcon,
  SunIcon,
  TransferIcon,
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
        <RowGroup id="investments" heading="Investments">
          <Row
            to="/overview/growth"
            Icon={ChartIcon}
            label="How it grew"
            sub="Paid in, return and the index beside it"
          />
          <Row
            to="/holdings/gains"
            Icon={HoldingsIcon}
            label="Gains"
            sub="What you sold and were paid, by tax year"
          />
          <Row
            to="/more/forecast"
            Icon={HourglassIcon}
            label="Forecast"
            sub="How long your money could last"
          />
          <Row
            to="/more/fees"
            Icon={PercentIcon}
            label="Fees"
            sub="What your investments cost a year"
          />
          <Row
            to="/holdings/overlap"
            Icon={OverlapIcon}
            label="Overlap"
            sub="What is inside your funds"
          />
        </RowGroup>
        <RowGroup id="money" heading="Money">
          <Row
            to="/more/paid"
            Icon={TransferIcon}
            label="Money in and out"
            sub="Paid in and taken out each tax year"
          />
          <Row
            to="/more/spending"
            Icon={WalletIcon}
            label="Spending"
            sub="What your bank accounts paid, by category"
          />
          <Row
            to="/more/bills"
            Icon={ReceiptIcon}
            label="Bills"
            sub="What is due, and what is left after it"
          />
          <Row
            to="/more/savers"
            Icon={CalendarIcon}
            label="Regular savers"
            sub="What to pay in each month for the most interest"
          />
        </RowGroup>
        <RowGroup id="data" heading="Data">
          <Row
            to="/more/connections"
            Icon={LinkIcon}
            label="Connections"
            sub="Accounts read for you every day"
          />
          <Row
            Icon={DownloadIcon}
            here
            label="Export all data"
            sub={exporting.busy ? 'Preparing the file' : 'CSV files for a spreadsheet, in one zip'}
            disabled={exporting.busy}
            onClick={() =>
              exporting.run(async () =>
                downloadFile(await api.exportAll(), `finance-${today()}.zip`),
              )
            }
          />
        </RowGroup>
        <RowGroup id="app" heading="App">
          <Row
            Icon={dark ? SunIcon : MoonIcon}
            here
            label={dark ? 'Use the light theme' : 'Use the dark theme'}
            onClick={toggleTheme}
          />
          <Row
            Icon={SignOutIcon}
            here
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
        </RowGroup>
        <Notice tone="error" role="alert">
          {exporting.problem ?? signOut.problem}
        </Notice>
      </div>
    </Screen>
  );
}
