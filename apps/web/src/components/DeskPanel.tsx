import { useEffect, useRef } from 'react';
import { Outlet, useElementAt } from '../app/router';
import { HeaderSlotProvider, InPanel, useHeaderSlotState } from './HeaderSlot';
import '../styles/desk-panel.css';

/**
 * The main area of a wide window when the screen opens as a panel (app/panels.ts): the screen
 * behind it, narrower, and the panel beside it. The panel has its own bar, where Back shows ×.
 */
export function DeskWithPanel({ behind }: { behind: string }) {
  const page = useElementAt()(behind);
  return (
    <div className="app-desk app-desk--form">
      <div className="app-desk__main">{page}</div>
      <DeskPanel />
    </div>
  );
}

function DeskPanel() {
  const bar = useHeaderSlotState();
  const panelRef = useRef<HTMLElement>(null);

  // Escape anywhere on the page closes the panel, unless a sheet over it is there to take it.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      event.preventDefault();
      panelRef.current?.querySelector<HTMLElement>('.screen-bar__back')?.click();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <HeaderSlotProvider slot={bar.slot}>
      <InPanel.Provider value>
        <section ref={panelRef} className="desk-panel desk-panel--form">
          <div className="desk-panel__bar screen-bar" ref={bar.setTarget} />
          <Outlet />
        </section>
      </InPanel.Provider>
    </HeaderSlotProvider>
  );
}
