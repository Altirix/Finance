import { useContext, type ReactNode } from 'react';
import { pageBehind } from '../app/panels';
import { Link, useLocation } from '../app/router';
import { originState } from '../app/up';
import { InPanel } from './HeaderSlot';

interface ChildLinkProps {
  to: string;
  className?: string;
  /** Accessible name, for a link that shows only an icon. */
  'aria-label'?: string;
  /** Marks the link as the one open now (a list row shown in the panel beside the list). */
  'aria-current'?: 'true';
  children: ReactNode;
}

/**
 * A link to a screen whose Back should return here (app/up.ts): it passes this
 * screen as the origin. Use it where the child's fixed parent is another screen.
 */
export function ChildLink({
  to,
  className,
  children,
  'aria-label': label,
  'aria-current': current,
}: ChildLinkProps) {
  const location = useLocation();
  // A link on the page behind an open panel: that page is the origin, not the panel it replaces.
  const behind = useContext(InPanel) ? null : pageBehind(location.pathname);
  const origin = behind === null ? location : { pathname: behind, search: '', state: null };
  return (
    <Link
      to={to}
      className={className}
      aria-label={label}
      aria-current={current}
      state={originState(origin)}
    >
      {children}
    </Link>
  );
}
