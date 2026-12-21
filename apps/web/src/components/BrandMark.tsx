/**
 * The Finance mark: a line that climbs, drawn like Balance's scales (24 unit grid, 2 unit stroke)
 * and the same as the tab icon (`public/icon.svg`). Always decorative: the name sits beside it.
 */
const MARK = 'M3 17l6-6 4 4 8-9M15 6h6v6';

export function BrandMark({ className }: { className?: string }) {
  return (
    <svg
      className={className ?? 'brand-mark'}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d={MARK}
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
