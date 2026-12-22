import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { BottomNav, HeaderTabs } from '../components/BottomNav';
import { BrandMark } from '../components/BrandMark';
import { DeskWithPanel } from '../components/DeskPanel';
import {
  HeaderSlotProvider,
  SideSlotProvider,
  useHeaderSlotState,
  useSideSlotState,
} from '../components/HeaderSlot';
import { pageBehind } from './panels';
import { Link, Outlet, useLocation } from './router';
import { screenRoot } from './screen-move';
import { useRecordTrail } from './up';
import { useWide } from './wide';
import '../styles/desktop.css';

/** The last part of a path that opens as a full-screen sheet: no tab bar, the action pinned. */
const isSheetPath = (pathname: string) => /\/(new|edit)$/.test(pathname);

/**
 * Shared layout, as in Balance: skip link, header pill, main landmark and the tabs (a floating bar
 * on a phone, text in the header on a wide window). `bare` is the frame before signing in.
 */
export function AppShell({ bare = false, children }: { bare?: boolean; children?: ReactNode }) {
  const { pathname } = useLocation();
  const first = useRef(true);
  const wideWindow = useWide();
  // On a wide window a form opens as a panel beside the screen it belongs to.
  const behind = wideWindow && !bare ? pageBehind(pathname) : null;
  const sheet = !bare && isSheetPath(pathname) && behind === null;
  const wide = wideWindow && !bare && !sheet;
  // The history trail that Back uses to tell "pop" from "replace" (app/up.ts).
  useRecordTrail();
  const header = useHeaderSlotState();
  const side = useSideSlotState();

  // Move focus to the content on route change so screen readers start at the new screen.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    screenRoot.current?.focus({ preventScroll: true });
  }, [pathname]);

  useKeepPageScroll(wide ? (behind ?? pathname) : null, pathname);

  const look = bare
    ? ' app-shell--entry'
    : sheet
      ? ' app-shell--sheet'
      : wide
        ? ' app-shell--wide'
        : '';
  // null is a screen with nothing to show yet, not a missing one.
  const content = children === undefined ? <Outlet /> : children;
  return (
    <HeaderSlotProvider slot={header.slot}>
      <SideSlotProvider slot={side.slot}>
        <div className={`app-shell${look}`}>
          <a className="skip-link" href="#main">
            Skip to content
          </a>
          <header className="app-header">
            <div className="app-header__inner app-column">
              {/* Wide: the brand always leads; the screen's bar follows as "/ title". */}
              {wide || !header.claimed ? (
                <Link to="/accounts" className="app-brand">
                  <BrandMark className="app-brand__mark" />
                  <span className="app-brand__name">Finance</span>
                </Link>
              ) : null}
              <div className="screen-bar" ref={header.setTarget} hidden={!header.claimed} />
              {wide ? <HeaderTabs /> : null}
            </div>
          </header>
          <main
            id="main"
            className={bare ? 'app-main app-main--bare app-column' : 'app-main app-column'}
            ref={screenRoot}
            tabIndex={-1}
          >
            {behind !== null ? (
              <DeskWithPanel behind={behind} />
            ) : wide ? (
              <div className="app-desk">
                <div className="app-desk__main">{content}</div>
                <aside className="app-side" ref={side.setTarget} hidden={!side.claimed} />
              </div>
            ) : (
              content
            )}
          </main>
          {bare || sheet || wide ? null : <BottomNav />}
        </div>
      </SideSlotProvider>
    </HeaderSlotProvider>
  );
}

/**
 * On a wide window a panel opens over the page it belongs to (app/panels.ts), and that
 * page is drawn again under it. Opening, switching or closing the panel keeps the window where it
 * was, so a tap far down a page does not send the list back to its top. `page` is the page
 * under the panel (null on a phone); the scroll is put back when it stays the same.
 */
function useKeepPageScroll(page: string | null, pathname: string) {
  const lastY = useRef(0);
  const lastPage = useRef(page);
  useEffect(() => {
    const onScroll = () => {
      lastY.current = window.scrollY;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  useLayoutEffect(() => {
    const same = page !== null && page === lastPage.current;
    lastPage.current = page;
    if (!same) return;
    // The page under the panel is drawn again, and may be short for a frame or two while its
    // parts load: put the scroll back once it is tall enough, then stop.
    const target = lastY.current;
    const put = () => {
      if (window.scrollY !== target) window.scrollTo(0, target);
      return window.scrollY === target;
    };
    if (put()) return;
    const grown = new ResizeObserver(() => {
      if (put()) grown.disconnect();
    });
    grown.observe(document.body);
    const stop = setTimeout(() => grown.disconnect(), 1000);
    return () => {
      grown.disconnect();
      clearTimeout(stop);
    };
  }, [page, pathname]);
}
