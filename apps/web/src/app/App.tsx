import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import { queryClient, sessionQuery } from '../api/queries';
import { SignIn } from '../screens/SignIn';
import { LoadProblem } from '../screens/parts';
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
  if (session.data?.signedIn === true) return <Outlet />;
  return (
    <AppShell bare>
      {session.data !== undefined ? (
        <SignIn provider={session.data.provider} />
      ) : session.isError ? (
        <LoadProblem error={session.error} onRetry={() => void session.refetch()} />
      ) : null}
    </AppShell>
  );
}
