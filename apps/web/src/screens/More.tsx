import { api, problemText } from '../api/client';
import { queryClient, sessionQuery } from '../api/queries';
import { ActionRow, NavRow, RowGroup } from '../components/Card';
import { LinkIcon, MoonIcon, SignOutIcon, SunIcon } from '../components/icons';
import { Notice } from '../components/Notice';
import { Screen } from '../components/Screen';
import { useTask } from '../components/useTask';
import { toggleTheme, useTheme } from '../features/theme/theme';

export function More() {
  const dark = useTheme() === 'dark';
  const signOut = useTask(problemText);
  return (
    <Screen title="More">
      <div className="stack">
        <RowGroup id="data" heading="Data">
          <li>
            <NavRow
              to="/more/connections"
              Icon={LinkIcon}
              label="Connections"
              sub="Trading 212, Kraken and Binance, read every day"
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
                  queryClient.setQueryData(sessionQuery.queryKey, { signedIn: false, ready: true });
                })
              }
            />
          </li>
        </RowGroup>
        <Notice tone="error" role="alert">
          {signOut.problem}
        </Notice>
      </div>
    </Screen>
  );
}
