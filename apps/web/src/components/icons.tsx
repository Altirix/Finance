import { createElement, type ReactNode } from 'react';
/** A path, or another SVG element with its attributes. */
type IconShape = string | readonly [string, Readonly<Record<string, string>>];

/**
 * Small line icons on a 24px grid. Hand-written paths, drawn with the text colour, so they need
 * no icon font, no image file and no inline style (strict CSP). Always decorative: the visible
 * label or an accessible name sits beside them.
 */
export function Icon(props: { className?: string; stroke?: string; children: ReactNode }) {
  return (
    <svg
      className={props.className ?? 'icon'}
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth={props.stroke ?? '2'}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {props.children}
    </svg>
  );
}

export interface IconProps {
  className?: string;
}

/** The SVG elements of an icon's shapes. */
export function drawShapes(shapes: readonly IconShape[]) {
  return shapes.map((shape) =>
    typeof shape === 'string'
      ? createElement('path', { key: shape, d: shape })
      : createElement(shape[0], { key: Object.values(shape[1]).join(), ...shape[1] }),
  );
}

/** An icon component from its shapes. */
function lineIcon(...shapes: IconShape[]) {
  return function LineIcon({ className }: IconProps) {
    return <Icon className={className}>{drawShapes(shapes)}</Icon>;
  };
}

export const MoreIcon = lineIcon('M5 12h.01M12 12h.01M19 12h.01');

export const ChevronLeftIcon = lineIcon('m15 6-6 6 6 6');

/** A wallet (Lucide "wallet", ISC). */
export const WalletIcon = lineIcon(
  'M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1',
  'M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4',
);

/** Lucide "layout-dashboard" (ISC). */
export const OverviewIcon = lineIcon(
  'M4 3h5a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM15 3h5a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z',
  'M15 12h5a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1zM4 16h5a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-3a1 1 0 0 1 1-1z',
);

/** Lucide "chart-pie" (ISC). */
export const HoldingsIcon = lineIcon(
  'M21 12c.6 0 1-.4 1-1a9 9 0 0 0-9-9c-.6 0-1 .4-1 1v8a1 1 0 0 0 1 1z',
  'M21.2 15.9A10 10 0 1 1 8 2.8',
);

/** Lucide "gauge" and "arrow-left-right" (ISC). */
export const GaugeIcon = lineIcon('m12 14 4-4', 'M3.34 19a10 10 0 1 1 17.32 0');

/** Months to pay in: regular savers. */
export const CalendarIcon = lineIcon(
  'M8 2v4M16 2v4M3 10h18',
  'M5 4h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z',
);

export const TransferIcon = lineIcon('M8 3 4 7l4 4M4 7h16', 'm16 21 4-4-4-4M20 17H4');

/** Lucide "history" (ISC). */
export const HistoryIcon = lineIcon(
  'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8',
  'M3 3v5h5M12 7v5l4 2',
);

export const RefreshIcon = lineIcon(
  'M20 11a8 8 0 0 0-14.3-4L4 9',
  'M4 4v5h5',
  'M4 13a8 8 0 0 0 14.3 4L20 15',
  'M20 20v-5h-5',
);

export const ChevronRightIcon = lineIcon('m9 6 6 6-6 6');

export const CloseIcon = lineIcon('M6 6l12 12M18 6 6 18');

export const CheckIcon = lineIcon('M5 12l5 5L20 7');

export const DownloadIcon = lineIcon('M12 3v12M7 10l5 5 5-5M4 21h16');

export const UploadIcon = lineIcon('M12 21V9M7 14l5-5 5 5M4 3h16');

export const ChartIcon = lineIcon('M4 20h16M7 20v-7M12 20V5M17 20v-10');

/** Lucide "hourglass" (ISC). */
export const HourglassIcon = lineIcon(
  'M5 22h14M5 2h14',
  'M17 22v-4.2a2 2 0 0 0-.6-1.4L12 12l-4.4 4.4a2 2 0 0 0-.6 1.4V22',
  'M7 2v4.2a2 2 0 0 0 .6 1.4L12 12l4.4-4.4a2 2 0 0 0 .6-1.4V2',
);

/** Lucide "target" (ISC). */
export const TargetIcon = lineIcon(
  'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z',
  'M18 12a6 6 0 1 1-12 0 6 6 0 0 1 12 0z',
  'M14 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0z',
);

/** Lucide "percent" (ISC). */
export const PercentIcon = lineIcon(
  'M19 5 5 19',
  'M9 6.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z',
  'M20 17.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z',
);

/** Two circles that share a part. */
export const OverlapIcon = lineIcon(
  'M15 12a6 6 0 1 1-12 0 6 6 0 0 1 12 0z',
  'M21 12a6 6 0 1 1-12 0 6 6 0 0 1 12 0z',
);

export const PlusIcon = lineIcon('M12 5v14M5 12h14');

export const MoonIcon = lineIcon('M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z');

export const SunIcon = lineIcon(
  'M12 3v2M12 19v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M3 12h2M19 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
);

/** Lucide "pencil", "trash-2" and "log-out" (ISC). */
/** Lucide "eye" (ISC). */
export const EyeIcon = lineIcon(
  'M2.1 12.3a1 1 0 0 1 0-.7 10.8 10.8 0 0 1 19.8 0 1 1 0 0 1 0 .7 10.8 10.8 0 0 1-19.8 0',
  'M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
);

/** Lucide "eye-off" (ISC). */
export const EyeOffIcon = lineIcon(
  'M10.7 5.1a10.7 10.7 0 0 1 11.2 6.6 1 1 0 0 1 0 .7 10.7 10.7 0 0 1-1.4 2.5',
  'M14.1 14.2a3 3 0 0 1-4.2-4.2',
  'M17.5 17.5a10.8 10.8 0 0 1-15.4-5.2 1 1 0 0 1 0-.7 10.8 10.8 0 0 1 4.4-5.1',
  'm2 2 20 20',
);

export const EditIcon = lineIcon('M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z', 'm15 5 4 4');

export const TrashIcon = lineIcon(
  'M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2',
  'M10 11v6M14 11v6',
);

/** A chain link: a provider that is read for you. */
export const LinkIcon = lineIcon(
  'M10 13.5a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.7-5.7l-1.4 1.4',
  'M14 10.5a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.7 5.7l1.4-1.4',
);

/** Lucide "receipt-text" (ISC). */
export const ReceiptIcon = lineIcon(
  'M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1z',
  'M8 8h8M8 12h8M8 16h5',
);
