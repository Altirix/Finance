import { api, problemText } from '../api/client';
import { queryClient, sessionQuery } from '../api/queries';
import { ActionRow, RowGroup } from '../components/Card';
import { MoonIcon, SignOutIcon, SunIcon } from '../components/icons';
import { Notice } from '../components/Notice';
import { PageHeader } from '../components/PageHeader';
import { useTask } from '../components/useTask';
import { toggleTheme, useTheme } from '../features/theme/theme';

export function More() {
  const dark = useTheme() === 'dark';
  const signOut = useTask(problemText);
  return (
    <section aria-labelledby="screen-title" className="stack">
      <PageHeader title="More" />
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
                queryClient.setQueryData(sessionQuery.queryKey, { signedIn: false, ready: true });
              })
            }
          />
        </li>
      </RowGroup>
      <Notice tone="error" role="alert">
        {signOut.problem}
      </Notice>
    </section>
  );
}
