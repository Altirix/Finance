import { NavLink } from '../app/router';
import { GaugeIcon, HoldingsIcon, MoreIcon, OverviewIcon, WalletIcon } from './icons';

/** The app's tabs. An account's own pages belong to Accounts. */
const NAV_ITEMS = [
  { to: '/overview', Icon: OverviewIcon, label: 'Overview' },
  { to: '/accounts', Icon: WalletIcon, label: 'Accounts' },
  { to: '/holdings', Icon: HoldingsIcon, label: 'Holdings' },
  { to: '/allowances', Icon: GaugeIcon, label: 'Allowances' },
  { to: '/more', Icon: MoreIcon, label: 'More' },
] as const;

/** The tab bar of a phone. NavLink sets aria-current="page" on the open one. */
export function BottomNav() {
  return (
    <nav className="bottom-nav" aria-label="Main">
      <ul className="bottom-nav__list">
        {NAV_ITEMS.map((item) => (
          <li key={item.to} className="bottom-nav__item">
            <NavLink to={item.to} className="bottom-nav__link">
              <item.Icon className="bottom-nav__icon" />
              <span className="bottom-nav__label">{item.label}</span>
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** The same tabs as text in the header pill of a wide window. */
export function HeaderTabs() {
  return (
    <nav className="header-tabs" aria-label="Main">
      <ul className="header-tabs__list">
        {NAV_ITEMS.map((item) => (
          <li key={item.to}>
            <NavLink to={item.to} className="header-tabs__link">
              {item.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
