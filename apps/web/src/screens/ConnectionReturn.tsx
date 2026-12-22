import { api, problemText } from '../api/client';
import { connectionsChanged } from '../api/queries';
import { Link, useLocation, useNavigate } from '../app/router';
import { MainActions } from '../components/MainActions';
import { Notice } from '../components/Notice';
import { Screen } from '../components/Screen';
import { useTask } from '../components/useTask';

const LIST = '/more/connections';

/** Where a provider sends the browser after a sign-in there, with a code in the address. */
export function ConnectionReturn() {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  const state = params.get('state');
  const code = params.get('code');
  return (
    <Screen title="Finish connecting" backTo={LIST}>
      {state === null || code === null ? (
        <div className="stack">
          <Notice tone="error">
            The sign-in was stopped, so nothing was connected. You can start again.
          </Notice>
          <MainActions grow>
            <Link to={LIST} className="button">
              Back to Connections
            </Link>
          </MainActions>
        </div>
      ) : (
        <Finish state={state} code={code} />
      )}
    </Screen>
  );
}

function Finish({ state, code }: { state: string; code: string }) {
  const navigate = useNavigate();
  const finish = useTask(problemText);
  return (
    <div className="stack">
      <Notice>
        You signed in at your bank. Press Finish to let Finance read your accounts. If the bank’s
        app asks you to allow it, do that first.
      </Notice>
      <Notice tone="error" role="alert">
        {finish.problem}
      </Notice>
      <MainActions grow>
        <button
          type="button"
          className="button"
          disabled={finish.busy || finish.state.kind === 'done'}
          onClick={() =>
            finish.run(async () => {
              const id = await api.finishConnection({ state, code });
              await connectionsChanged();
              await navigate(`${LIST}/${id}`, { replace: true, state: { notice: 'Connected.' } });
            })
          }
        >
          {finish.busy ? 'Reading your accounts' : 'Finish'}
        </button>
      </MainActions>
    </div>
  );
}
