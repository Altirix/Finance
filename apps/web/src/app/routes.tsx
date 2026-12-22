import { AccountForm, EditAccount } from '../screens/AccountForm';
import { AccountPage } from '../screens/AccountPage';
import { Accounts } from '../screens/Accounts';
import { Benchmark } from '../screens/Benchmark';
import { Bills } from '../screens/Bills';
import { CapitalGains } from '../screens/CapitalGains';
import { ConnectionForm, ReplaceKey } from '../screens/ConnectionForm';
import { ConnectionPage } from '../screens/ConnectionPage';
import { Connections } from '../screens/Connections';
import { ConnectionReturn } from '../screens/ConnectionReturn';
import { Allowances } from '../screens/Allowances';
import { Fees } from '../screens/Fees';
import { Forecast } from '../screens/Forecast';
import { Gains } from '../screens/Gains';
import { HoldingPage } from '../screens/HoldingPage';
import { Holdings } from '../screens/Holdings';
import { ImportFiles } from '../screens/ImportFiles';
import { MoneyInOut } from '../screens/MoneyInOut';
import { More } from '../screens/More';
import { NotFound } from '../screens/NotFound';
import { Overlap } from '../screens/Overlap';
import { Overview } from '../screens/Overview';
import { Prices } from '../screens/Prices';
import { RegularSavers } from '../screens/RegularSavers';
import { Spending } from '../screens/Spending';
import { SpendingRules } from '../screens/SpendingRules';
import { TaxReturn } from '../screens/TaxReturn';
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
          { path: '/', element: <Navigate to="/overview" replace /> },
          { path: '/overview', element: <Overview /> },
          { path: '/overview/forecast', element: <Forecast /> },
          { path: '/overview/fees', element: <Fees /> },
          { path: '/overview/values/new', element: <ValuesForm /> },
          { path: '/accounts', element: <Accounts /> },
          { path: '/accounts/new', element: <AccountForm /> },
          { path: '/accounts/paid', element: <MoneyInOut /> },
          { path: '/accounts/:accountId', element: <AccountPage /> },
          { path: '/accounts/:accountId/import', element: <ImportFiles /> },
          { path: '/accounts/:accountId/prices', element: <Prices /> },
          { path: '/accounts/:accountId/edit', element: <EditAccount /> },
          { path: '/holdings', element: <Holdings /> },
          { path: '/holdings/gains', element: <Gains /> },
          { path: '/holdings/overlap', element: <Overlap /> },
          { path: '/holdings/:instrumentId', element: <HoldingPage /> },
          { path: '/accounts/:accountId/transfer/new', element: <TransferForm /> },
          { path: '/overview/benchmark', element: <Benchmark /> },
          { path: '/allowances', element: <Allowances /> },
          { path: '/allowances/gains', element: <CapitalGains /> },
          { path: '/allowances/return', element: <TaxReturn /> },
          { path: '/more', element: <More /> },
          { path: '/more/connections', element: <Connections /> },
          { path: '/more/connections/new', element: <ConnectionForm /> },
          { path: '/more/connections/signed-in', element: <ConnectionReturn /> },
          { path: '/more/connections/:connectionId', element: <ConnectionPage /> },
          { path: '/more/connections/:connectionId/edit', element: <ReplaceKey /> },
          { path: '/more/spending', element: <Spending /> },
          { path: '/more/spending/rules', element: <SpendingRules /> },
          { path: '/more/bills', element: <Bills /> },
          { path: '/more/savers', element: <RegularSavers /> },
          { path: '*', element: <NotFound /> },
        ],
      },
    ],
  },
];
