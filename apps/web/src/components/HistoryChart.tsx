import { useId, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { dayText } from './dates';
import { formatAmount, formatChange, formatShort } from './money';
import '../styles/history-chart.css';

export interface ChartPoint {
  date: string;
  value: number;
  /** What the value is compared with, such as the money paid in; null when it is not known. */
  base?: number | null;
  /** What the value could be instead: the edges of three bands around it, from low to high. */
  bands?: readonly [number, number, number, number];
}

/** The bands from the top down, as they are drawn and listed. */
const BANDS = ['high', 'middle', 'low'] as const;
type Band = (typeof BANDS)[number];
/** Where each one's lower edge is in `bands`. */
const BAND_AT = { low: 0, middle: 1, high: 2 } as const;

interface HistoryChartProps {
  /** What the chart shows, for a screen reader. */
  label: string;
  /** Oldest first, one for each day. */
  points: readonly ChartPoint[];
  currency: string;
  /** The name of the dashed line; left out when the chart has none. */
  baseName?: string;
  /** What the gap between the two lines is, for a screen reader: growth, unless it is said here. */
  gapName?: string;
  /** The names of the points' `bands`, each shaded in its own colour. Not with a base. */
  bandNames?: Record<Band, string>;
  /** How points are named when a day says too little, such as by age. */
  naming?: { text: (point: ChartPoint) => string; column: string; caption: string };
  /** How an amount is written, when not to the penny. */
  amountText?: (amount: number) => string;
  /** The values are changes, written with their sign. */
  signed?: boolean;
  /** A control at the end of the line of figures. */
  action?: ReactNode;
}

/** The plot is drawn in a square of this size, then stretched over the box. */
const SIZE = 100;
const TICKS = 3;

/** Round amounts that cover all values, with about `TICKS` steps between them. */
export function niceScale(values: readonly number[]): { low: number; high: number; step: number } {
  const [min, max] = [Math.min(...values), Math.max(...values)];
  // A flat line still needs a height: a tenth of its value, or one pound.
  const range = max - min || Math.abs(max) / 10 || 100;
  const rough = range / TICKS;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, ([1, 2, 5, 10].find((n) => n * power >= rough) ?? 10) * power);
  const low = Math.floor(min / step) * step;
  return { low, high: Math.max(Math.ceil(max / step) * step, low + step), step };
}

/** The lines in the plot. A day with no base breaks the dashed line. */
function pathOf(points: readonly { x: number; y: number | null }[]): string {
  let pen = 'M';
  return points
    .flatMap(({ x, y }) => {
      if (y === null) {
        pen = 'M';
        return [];
      }
      const part = `${pen}${x.toFixed(3)} ${y.toFixed(3)}`;
      pen = 'L';
      return part;
    })
    .join('');
}

/** The area between two lines. */
const areaOf = (top: Parameters<typeof pathOf>[0], bottom: Parameters<typeof pathOf>[0]) =>
  `${pathOf(top)}${pathOf([...bottom].reverse()).replace('M', 'L')}Z`;

/** What a band is known by: the outer edge of the high and low ones, and the line in the middle. */
const bandAmount = ({ value, bands }: ChartPoint, band: Band): number =>
  bands === undefined || band === 'middle' ? value : bands[band === 'high' ? 3 : 0];

const BY_DAY = {
  text: (point: ChartPoint) => dayText(point.date),
  column: 'Day',
  caption: 'the last value of each month',
};

/** The last point of each month, newest first: the chart as a table that stays short. */
const monthEnds = (points: readonly ChartPoint[]): ChartPoint[] =>
  points.filter((p, i) => points[i + 1]?.date.slice(0, 7) !== p.date.slice(0, 7)).reverse();

/**
 * Value over time, with a dashed base line if there is one: the gap between them is the growth, or what `gapName` says. Moving over the
 * chart, or the arrow keys, picks a day, and the figures above it change to that day.
 */
export function HistoryChart(props: HistoryChartProps) {
  const { label, points, currency, baseName, gapName = 'Growth', bandNames, action } = props;
  const { naming = BY_DAY } = props;
  const write = props.signed === true ? formatChange : formatAmount;
  const text = props.amountText ?? ((amount: number) => write(amount, currency));
  const [picked, setPicked] = useState<number | null>(null);
  const tableId = useId();
  const last = points.length - 1;
  const at = Math.min(picked ?? last, last);
  const point = points[at];
  const first = points[0];
  const final = points[last];
  if (point === undefined || first === undefined || final === undefined || last === 0) return null;

  const { low, high, step } = niceScale(
    points.flatMap((p) => [p.value, p.base ?? p.value, ...(p.bands ?? [])]),
  );
  const time = (date: string) => Date.parse(date);
  const [begin, length] = [time(first.date), time(final.date) - time(first.date)];
  const xOf = (date: string) => ((time(date) - begin) / length) * SIZE;
  const yOf = (amount: number) => ((high - amount) / (high - low)) * SIZE;
  const line = points.map((p) => ({ x: xOf(p.date), y: yOf(p.value) }));
  const base = points.map((p) => ({ x: xOf(p.date), y: p.base == null ? null : yOf(p.base) }));
  const whole = base.every((p) => p.y !== null);
  const edge = (at: 0 | 1 | 2 | 3) =>
    points.map((p) => ({ x: xOf(p.date), y: yOf(p.bands?.[at] ?? p.value) }));
  const ticks = Array.from(
    { length: Math.round((high - low) / step) + 1 },
    (_, i) => low + i * step,
  );

  const pick = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * SIZE;
    const near = line.reduce(
      (best, p, i) => (Math.abs(p.x - x) < Math.abs((line[best]?.x ?? 0) - x) ? i : best),
      0,
    );
    setPicked(near);
  };
  const move = (event: KeyboardEvent) => {
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: last }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    setPicked(Math.min(Math.max(to, 0), last));
  };

  const gap = point.base == null ? null : formatChange(point.value - point.base, currency);
  const value = text(point.value);
  const baseText = point.base == null ? 'Not known' : formatAmount(point.base, currency);
  return (
    <figure className="history-chart" aria-label={label}>
      <div className="history-chart__head">
        {bandNames === undefined ? null : (
          <p className="text-meta history-chart__at">{naming.text(point)}</p>
        )}
        <dl className="history-chart__figures">
          {bandNames === undefined ? (
            <Figure name={naming.text(point)} mark="value">
              {value}
            </Figure>
          ) : (
            BANDS.map((band) => (
              <Figure key={band} name={bandNames[band]} mark={band}>
                {text(bandAmount(point, band))}
              </Figure>
            ))
          )}
          {baseName === undefined ? null : (
            <Figure name={baseName} mark="base">
              {baseText}
            </Figure>
          )}
        </dl>
        {action}
      </div>
      <div className="history-chart__frame">
        <div
          className="history-chart__plot"
          role="slider"
          tabIndex={0}
          aria-label={`${label}: day`}
          aria-valuemin={0}
          aria-valuemax={last}
          aria-valuenow={at}
          aria-valuetext={[
            naming.text(point),
            ...(bandNames === undefined
              ? [`${props.signed === true ? 'growth' : 'value'} ${value}`]
              : BANDS.map((b) => `${bandNames[b].toLowerCase()} ${text(bandAmount(point, b))}`)),
            ...(baseName === undefined ? [] : [`${baseName.toLowerCase()} ${baseText}`]),
            ...(gap === null ? [] : [`${gapName.toLowerCase()} ${gap}`]),
          ].join(', ')}
          onPointerMove={pick}
          onPointerDown={pick}
          onPointerLeave={() => setPicked(null)}
          onBlur={() => setPicked(null)}
          onKeyDown={move}
        >
          <svg viewBox={`0 0 ${SIZE} ${SIZE}`} preserveAspectRatio="none" aria-hidden="true">
            {ticks.map((tick) => (
              <path key={tick} className="history-chart__grid" d={`M0 ${yOf(tick)}H${SIZE}`} />
            ))}
            {bandNames !== undefined ? (
              BANDS.map((band) => (
                <path
                  key={band}
                  className={`history-chart__band history-chart__band--${band}`}
                  d={areaOf(edge((BAND_AT[band] + 1) as 1 | 2 | 3), edge(BAND_AT[band]))}
                />
              ))
            ) : whole ? (
              <path className="history-chart__gap" d={areaOf(line, base)} />
            ) : null}
            <path className="history-chart__base" d={pathOf(base)} />
            <path className="history-chart__line" d={pathOf(line)} />
            {picked === null ? null : (
              <path className="history-chart__day" d={`M${xOf(point.date)} 0V${SIZE}`} />
            )}
          </svg>
          <span
            className="history-chart__dot"
            style={{ left: `${xOf(point.date)}%`, top: `${yOf(point.value)}%` }}
          />
        </div>
        <div className="history-chart__scale" aria-hidden="true">
          {ticks.map((tick) => (
            <span key={tick} style={{ top: `${yOf(tick)}%` }}>
              {formatShort(tick, currency)}
            </span>
          ))}
        </div>
        <div className="history-chart__days" aria-hidden="true">
          <span>{naming.text(first)}</span>
          <span>{naming.text(final)}</span>
        </div>
      </div>
      <details className="history-chart__more">
        <summary>Show as a table</summary>
        <table aria-labelledby={tableId}>
          <caption id={tableId}>
            {label}, {naming.caption}
          </caption>
          <thead>
            <tr>
              <th scope="col">{naming.column}</th>
              {bandNames === undefined ? (
                <th scope="col">{props.signed === true ? 'Growth' : 'Value'}</th>
              ) : (
                BANDS.map((band) => (
                  <th key={band} scope="col">
                    {bandNames[band]}
                  </th>
                ))
              )}
              {baseName === undefined ? null : <th scope="col">{baseName}</th>}
            </tr>
          </thead>
          <tbody>
            {monthEnds(points).map((p) => (
              <tr key={p.date}>
                <th scope="row">{naming.text(p)}</th>
                {bandNames === undefined ? (
                  <td>{text(p.value)}</td>
                ) : (
                  BANDS.map((band) => <td key={band}>{text(bandAmount(p, band))}</td>)
                )}
                {baseName === undefined ? null : (
                  <td>{p.base == null ? 'Not known' : formatAmount(p.base, currency)}</td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

/** One figure above the chart. Its mark is drawn like its line, so this is the legend as well. */
function Figure(props: { name: string; mark: 'value' | 'base' | Band; children: ReactNode }) {
  return (
    <div>
      <dt className="text-meta">
        <span
          className={`history-chart__key history-chart__key--${props.mark}`}
          aria-hidden="true"
        />
        {props.name}
      </dt>
      <dd className="text-amount">{props.children}</dd>
    </div>
  );
}
