import { AccountForm, EditAccount } from '../screens/AccountForm';
import { AccountPage } from '../screens/AccountPage';
import { Accounts } from '../screens/Accounts';
import { Allowances } from '../screens/Allowances';
import { MoneyInOut } from '../screens/MoneyInOut';
import { More } from '../screens/More';
import { NotFound } from '../screens/NotFound';
import { TransferForm } from '../screens/TransferForm';
import { ValuesForm } from '../screens/ValuesForm';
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
          { path: '/accounts/values/new', element: <ValuesForm /> },
          { path: '/accounts/paid', element: <MoneyInOut /> },
          { path: '/accounts/:accountId', element: <AccountPage /> },
          { path: '/accounts/:accountId/edit', element: <EditAccount /> },
          { path: '/accounts/:accountId/transfer/new', element: <TransferForm /> },
          { path: '/allowances', element: <Allowances /> },
          { path: '/more', element: <More /> },
          { path: '*', element: <NotFound /> },
        ],
      },
    ],
  },
];
