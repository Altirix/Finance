import type { ReactNode } from 'react';
import { Link, useLocation } from '../app/router';
import { originState } from '../app/up';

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
  return (
    <Link
      to={to}
      className={className}
      aria-label={label}
      aria-current={current}
      state={originState(location)}
    >
      {children}
    </Link>
  );
}
