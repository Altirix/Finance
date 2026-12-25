import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { queryClient, sessionQuery } from '../api/queries';
import { allowAutoSignIn } from '../features/session/auto-sign-in';
import { SignIn } from '../screens/SignIn';
import { LoadProblem } from '../components/Loaded';
import { AppShell } from './AppShell';
import { ErrorBoundary } from './ErrorBoundary';
import { Outlet, RouterProvider, type Router } from './router';

export function App({ router }: { router: Router }) {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ErrorBoundary>
  );
}

/** The root of the route table: the screens for a signed-in browser, else the sign-in screen. */
export function SignedInOnly() {
  const session = useQuery(sessionQuery);
  const signedIn = session.data?.signedIn === true;
  useEffect(() => {
    if (signedIn) allowAutoSignIn();
  }, [signedIn]);
  if (signedIn) return <Outlet />;
  return (
    <AppShell bare>
      {session.data !== undefined ? (
        <SignIn provider={session.data.provider} />
      ) : session.isError ? (
        <LoadProblem query={session} />
      ) : null}
    </AppShell>
  );
}
