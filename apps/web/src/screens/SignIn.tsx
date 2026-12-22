import { SIGN_IN_PROBLEM_PARAM, SIGN_IN_PROBLEMS, type SignInProblem } from '@finance/core';
import { api, problemText } from '../api/client';
import { goTo } from '../api/leave';
import { useLocation } from '../app/router';
import { Notice } from '../components/Notice';
import { useTask } from '../components/useTask';

/** Why the provider sent the browser back without signing it in. */
const problemOf = (name: string): Record<SignInProblem, string> => ({
  cancelled: `The sign-in at ${name} was stopped. Try again.`,
  not_allowed: `Your ${name} account is not allowed to use Finance.`,
  expired: 'The sign-in took too long. Try again.',
  too_many: 'Too many attempts. Wait a few minutes, then try again.',
  unavailable: `${name} cannot be reached. Try again later.`,
  failed: `${name} did not sign you in. Try again.`,
});

/** The only way in: `provider` is the name of the SSO provider. */
export function SignIn({ provider }: { provider: string }) {
  const { pathname, search } = useLocation();
  const leaving = useTask(problemText);
  const params = new URLSearchParams(search);
  const came = SIGN_IN_PROBLEMS.find((p) => p === params.get(SIGN_IN_PROBLEM_PARAM));
  params.delete(SIGN_IN_PROBLEM_PARAM);
  const from = params.size === 0 ? pathname : `${pathname}?${params.toString()}`;
  const cameWith = came === undefined ? null : problemOf(provider)[came];
  return (
    <section aria-labelledby="screen-title" className="stack">
      <h1 id="screen-title">Sign in</h1>
      <Notice tone="error" role="alert">
        {leaving.state.kind === 'idle' ? cameWith : leaving.problem}
      </Notice>
      <button
        type="button"
        className="button button--block"
        disabled={leaving.busy}
        onClick={() => leaving.run(async () => goTo((await api.startSignIn(from)).url))}
      >
        {`Continue with ${provider}`}
      </button>
    </section>
  );
}
