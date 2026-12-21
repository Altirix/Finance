import { AccountForm, EditAccount } from '../screens/AccountForm';
import { AccountPage } from '../screens/AccountPage';
import { Accounts } from '../screens/Accounts';
import { ConnectionForm, ReplaceKey } from '../screens/ConnectionForm';
import { ConnectionPage } from '../screens/ConnectionPage';
import { Connections } from '../screens/Connections';
import { More } from '../screens/More';
import { NotFound } from '../screens/NotFound';
import { SignedInOnly } from './App';
import { AppShell } from './AppShell';
import { CrashScreen } from './ErrorBoundary';
import { Navigate, type RouteObject } from './router';

/** Every screen. The first path that matches wins, so `/accounts/new` is above `/accounts/:id`. */
export const routes: RouteObject[] = [
  {
    element: <SignedInOnly />,
    children: [
      {
        element: <AppShell />,
        errorElement: <CrashScreen />,
        children: [
          { path: '/', element: <Navigate to="/accounts" replace /> },
          { path: '/accounts', element: <Accounts /> },
          { path: '/accounts/new', element: <AccountForm /> },
          { path: '/accounts/:accountId', element: <AccountPage /> },
          { path: '/accounts/:accountId/edit', element: <EditAccount /> },
          { path: '/more', element: <More /> },
          { path: '/more/connections', element: <Connections /> },
          { path: '/more/connections/new', element: <ConnectionForm /> },
          { path: '/more/connections/:connectionId', element: <ConnectionPage /> },
          { path: '/more/connections/:connectionId/edit', element: <ReplaceKey /> },
          { path: '*', element: <NotFound /> },
        ],
      },
    ],
  },
];
