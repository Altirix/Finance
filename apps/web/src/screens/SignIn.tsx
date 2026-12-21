import { useState } from 'react';
import { api, problemText } from '../api/client';
import { queryClient, sessionQuery } from '../api/queries';
import { FieldBlock } from '../components/FieldBlock';
import { Notice } from '../components/Notice';
import { useSubmit } from '../components/useSubmit';

const PASSWORD = 'password';

export function SignIn({ ready }: { ready: boolean }) {
  const [password, setPassword] = useState('');
  const form = useSubmit(problemText, () => {
    if (password === '') return PASSWORD;
    return async () => {
      await api.signIn(password);
      await queryClient.invalidateQueries({ queryKey: sessionQuery.queryKey });
    };
  });
  const missing = form.attempted && password === '';
  return (
    <section aria-labelledby="screen-title">
      <h1 id="screen-title">Sign in</h1>
      {ready ? (
        <form className="stack" noValidate onSubmit={form.onSubmit}>
          <FieldBlock
            id={PASSWORD}
            label="Password"
            error={missing ? 'Enter your password' : form.problem}
            ask={{ value: password, text: 'Enter your password' }}
          >
            {(aria) => (
              <input
                id={PASSWORD}
                name={PASSWORD}
                className="input"
                type="password"
                autoComplete="current-password"
                autoFocus
                value={password}
                {...aria}
                onChange={(event) => {
                  setPassword(event.target.value);
                  form.reset();
                }}
              />
            )}
          </FieldBlock>
          <button type="submit" className="button button--block" disabled={form.busy}>
            {form.busy ? 'Signing in' : 'Sign in'}
          </button>
        </form>
      ) : (
        <Notice tone="warning">
          No password is set yet. Run the set-password command on the server, then reload this page.
        </Notice>
      )}
    </section>
  );
}
