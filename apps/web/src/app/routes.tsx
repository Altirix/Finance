import type { ReactElement } from 'react';
import { AccountForm, EditAccount } from '../screens/AccountForm';
import { AccountPage } from '../screens/AccountPage';
import { Accounts } from '../screens/Accounts';
import { Bills } from '../screens/Bills';
import { ConnectionForm, ReplaceKey } from '../screens/ConnectionForm';
import { ConnectionPage } from '../screens/ConnectionPage';
import { Connections } from '../screens/Connections';
import { ConnectionReturn } from '../screens/ConnectionReturn';
import { Fees } from '../screens/Fees';
import { Forecast } from '../screens/Forecast';
import { Gains } from '../screens/Gains';
import { HoldingPage } from '../screens/HoldingPage';
import { Holdings } from '../screens/Holdings';
import { HowItGrew } from '../screens/HowItGrew';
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
import { Tax } from '../screens/Tax';
import { TaxDetail } from '../screens/TaxDetail';
import { TaxReturn } from '../screens/TaxReturn';
import { TransferForm } from '../screens/TransferForm';
import { ValuesForm } from '../screens/ValuesForm';
import { WithAmounts } from '../components/hidden-amounts';
import { SignedInOnly } from './App';
import { AppShell } from './AppShell';
import { CrashScreen } from './ErrorBoundary';
import { Navigate, type RouteObject } from './router';

/** Every screen. The first path that matches wins, so `/accounts/new` is above `/accounts/:id`. */
const screens: { path: string; element: ReactElement }[] = [
  { path: '/', element: <Navigate to="/overview" replace /> },
  { path: '/overview', element: <Overview /> },
  { path: '/overview/growth', element: <HowItGrew /> },
  { path: '/overview/values/new', element: <ValuesForm /> },
  { path: '/accounts', element: <Accounts /> },
  { path: '/accounts/new', element: <AccountForm /> },
  { path: '/accounts/:accountId', element: <AccountPage /> },
  { path: '/accounts/:accountId/import', element: <ImportFiles /> },
  { path: '/accounts/:accountId/prices', element: <Prices /> },
  { path: '/accounts/:accountId/edit', element: <EditAccount /> },
  { path: '/holdings', element: <Holdings /> },
  { path: '/holdings/gains', element: <Gains /> },
  { path: '/holdings/overlap', element: <Overlap /> },
  { path: '/holdings/:instrumentId', element: <HoldingPage /> },
  { path: '/accounts/:accountId/transfer/new', element: <TransferForm /> },
  { path: '/tax', element: <Tax /> },
  { path: '/tax/return', element: <TaxReturn /> },
  { path: '/tax/isas', element: <TaxDetail key="isas" part="isas" /> },
  { path: '/tax/lifetime', element: <TaxDetail key="lifetime" part="lifetime" /> },
  { path: '/tax/pensions', element: <TaxDetail key="pensions" part="pensions" /> },
  { path: '/tax/interest', element: <TaxDetail key="interest" part="interest" /> },
  { path: '/tax/dividends', element: <TaxDetail key="dividends" part="dividends" /> },
  { path: '/more', element: <More /> },
  { path: '/more/connections', element: <Connections /> },
  { path: '/more/connections/new', element: <ConnectionForm /> },
  { path: '/more/connections/signed-in', element: <ConnectionReturn /> },
  { path: '/more/connections/:connectionId', element: <ConnectionPage /> },
  { path: '/more/connections/:connectionId/edit', element: <ReplaceKey /> },
  { path: '/more/forecast', element: <Forecast /> },
  { path: '/more/fees', element: <Fees /> },
  { path: '/more/paid', element: <MoneyInOut /> },
  { path: '/more/spending', element: <Spending /> },
  { path: '/more/spending/rules', element: <SpendingRules /> },
  { path: '/more/bills', element: <Bills /> },
  { path: '/more/savers', element: <RegularSavers /> },
  { path: '*', element: <NotFound /> },
];

/** The screens in their frame, each drawn again when amounts are hidden or shown. */
export const routes: RouteObject[] = [
  {
    element: <SignedInOnly />,
    children: [
      {
        element: <AppShell />,
        errorElement: <CrashScreen />,
        children: screens.map(({ path, element }) => ({
          path,
          element: <WithAmounts>{element}</WithAmounts>,
        })),
      },
    ],
  },
];
