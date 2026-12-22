import { useContext, type ReactNode } from 'react';
import { pageBehind } from '../app/panels';
import { Link, useLocation, useNavigate } from '../app/router';
import { upTarget } from '../app/up';
import { ChevronLeftIcon, CloseIcon } from './icons';
import { InPanel, ScreenBar } from './HeaderSlot';

interface PageHeaderProps {
  title: ReactNode;
  /** Id of the h1, for `aria-labelledby` on the screen section. */
  titleId?: string;
  /**
   * The fixed parent of this screen; left out on a top-level screen: no back button. Back is "up"
   * (app/up.ts): to the origin a link passed, else to this parent; it pops the history when the
   * parent is the entry below, and replaces this entry otherwise.
   */
  backTo?: string;
  /** A button or link at the end. */
  action?: ReactNode;
}

/**
 * Header of a screen, drawn in the header pill (`ScreenBar`): a 44px back button, the title as
 * h1, and an optional action at the end. A long title ends in an ellipsis.
 */
export function PageHeader({ title, titleId = 'screen-title', backTo, action }: PageHeaderProps) {
  return (
    <ScreenBar>
      {backTo === undefined ? null : <BackLink to={backTo} />}
      <h1 id={titleId} className="page-header__title">
        {title}
      </h1>
      {action === undefined ? null : <div className="page-header__action">{action}</div>}
    </ScreenBar>
  );
}

/**
 * The back arrow of a screen with a parent route. Back is "up" (app/up.ts): to
 * the origin a link passed, else to the parent; a pop when that is the entry below, else a
 * replace.
 */
function BackLink({ to }: { to: string }) {
  const location = useLocation();
  const navigate = useNavigate();
  // Back out of a desktop panel closes it. Back to a page that is a panel too is an arrow.
  const closes = useContext(InPanel) && pageBehind(to) === null;
  const up = upTarget(location.state, to);
  return (
    <Link
      to={up.to}
      state={up.state}
      replace
      className="icon-button icon-button--framed screen-bar__back"
      aria-label={closes ? 'Close' : 'Back'}
      onClick={(event) => {
        // Read again at the tap: the trail may have moved since this header was drawn.
        if (!upTarget(location.state, to).pop) return;
        event.preventDefault();
        void navigate(-1);
      }}
    >
      {closes ? <CloseIcon /> : <ChevronLeftIcon />}
    </Link>
  );
}
