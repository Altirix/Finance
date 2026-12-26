import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/* What docs/design holds: the list of screens, their boards, and the page that shows both. */

export const DESIGN = fileURLToPath(new URL('../../docs/design/', import.meta.url));
export const THEMES = ['light', 'dark'] as const;
export const SIZES = ['phone', 'desktop'] as const;
export type Theme = (typeof THEMES)[number];
export type Size = (typeof SIZES)[number];

export interface Screen {
  id: string;
  name: string;
  /** `{Stocks ISA}` is the id of the account, holding or connection of that name in the fixture. */
  path: string;
  /** The buttons to press before the picture is taken, by their names, in order. */
  press?: string[];
  /** What to pick in a form's dropdowns before the picture is taken: the label, then the option. */
  pick?: Record<string, string>;
  /** Answers of the API that differ from the fixture's. */
  answers?: Record<string, unknown>;
  /** A taller window for a screen that goes on below it. */
  heights?: Partial<Record<Size, number>>;
}

export interface DesignMap {
  sizes: Record<Size, { width: number; height: number }>;
  drift: {
    /** Percent of the picture that may differ. */
    allowed: number;
    /** More for one picture, such as "accounts.phone.dark", with the reason. */
    accepted: Record<string, { max: number; why: string }>;
  };
  screens: Screen[];
  /** Routes that need no board, with the reason. */
  withoutBoard: Record<string, string>;
}

export interface Fixture {
  now: string;
  answers: Record<string, unknown>;
}

const readJson = (name: string): unknown => JSON.parse(readFileSync(DESIGN + name, 'utf8'));
export const readMap = () => readJson('screens.json') as DesignMap;
export const readFixture = () => readJson('fixture.json') as Fixture;

export const boardFile = (id: string, size: Size) => `boards/${id}.${size}.html`;
export const pictureFile = (kind: 'board' | 'app', id: string, size: Size, theme: Theme) =>
  `pictures/${id}.${size}.${theme}.${kind}.webp`;

/** What is done on a screen before its picture is taken, in words. */
function stepsText({ press = [], pick = {} }: Screen): string {
  const pressed =
    press.length === 0 ? [] : [`pressing ${press.map((name) => `"${name}"`).join(', then ')}`];
  const picked = Object.entries(pick).map(([label, option]) => `picking "${option}" as ${label}`);
  const steps = [...pressed, ...picked];
  return steps.length === 0 ? '' : `, after ${steps.join(', then ')}`;
}

/** The screen's path with each `{name}` turned into the id the fixture has for it. */
export function pathOf(screen: Screen, { answers }: Fixture): string {
  const { accounts } = answers['/accounts'] as { accounts: { id: string; name: string }[] };
  const { positions } = answers['/holdings'] as {
    positions: { instrumentId: string; name: string }[];
  };
  const { connections } = answers['/connections'] as {
    connections: { id: string; name: string }[];
  };
  return screen.path.replace(/\{(.+?)\}/g, (_, name: string) => {
    const id =
      accounts.find((a) => a.name === name)?.id ??
      connections.find((c) => c.name === name)?.id ??
      positions.find((p) => p.name === name)?.instrumentId;
    if (id === undefined) throw new Error(`${screen.id}: the fixture has no "${name}"`);
    return id;
  });
}

/** Why a picture fails, or null. */
export function driftProblem(key: string, score: number, { drift }: DesignMap): string | null {
  const accepted = drift.accepted[key];
  const max = accepted?.max ?? drift.allowed;
  return score <= max ? null : `${key} differs from its board by ${score}%, more than ${max}%`;
}

/** What the map and the files disagree on, one line each. `routes` are the web app's paths. */
export function mapProblems(map: DesignMap, routes: readonly string[]): string[] {
  /** An address can end in what a provider puts there; a route does not. */
  const shape = (path: string) => path.replace(/\?.*$/, '').replace(/:\w+|\{.+?\}/g, '*');
  const drawn = new Set(map.screens.map((s) => shape(s.path)));
  const keys = new Set(
    map.screens.flatMap((s) => SIZES.flatMap((z) => THEMES.map((t) => `${s.id}.${z}.${t}`))),
  );
  const needed = map.screens.flatMap((s) =>
    SIZES.flatMap((size) => [
      boardFile(s.id, size),
      ...THEMES.flatMap((t) => [
        pictureFile('board', s.id, size, t),
        pictureFile('app', s.id, size, t),
      ]),
    ]),
  );
  return [
    ...routes
      .filter((route) => !(route in map.withoutBoard) && !drawn.has(shape(route)))
      .map((route) => `${route} has no board: add it to docs/design/screens.json`),
    ...needed.filter((file) => !existsSync(DESIGN + file)).map((file) => `${file} is missing`),
    ...Object.keys(map.drift.accepted)
      .filter((key) => !keys.has(key))
      .map((key) => `drift.accepted names ${key}, which is no picture`),
  ];
}

/** docs/design/README.md: every board beside the app. */
export function comparisonPage(map: DesignMap): string {
  const image = (kind: 'board' | 'app', s: Screen, size: Size, theme: Theme) =>
    `<img src="${pictureFile(kind, s.id, size, theme)}" width="${size === 'phone' ? 240 : 420}" alt="${s.name}, ${size}, ${theme}: ${kind}">`;
  const table = (s: Screen, size: Size) =>
    [
      `<table>`,
      `<tr><th></th><th>Board, ${size}</th><th>App, ${size}</th></tr>`,
      ...THEMES.map(
        (theme) =>
          `<tr><th>${theme}</th><td>${image('board', s, size, theme)}</td><td>${image('app', s, size, theme)}</td></tr>`,
      ),
      `</table>`,
    ].join('\n');
  const accepted = Object.entries(map.drift.accepted);
  return `<!-- Written by \`pnpm design:compare\`. Do not edit by hand. -->

# Boards and the app

Each screen as designed, beside the screen as built, with the same made-up data. The board is what the app should look like. How to change one: [design-map.md](design-map.md).

A picture may differ from its board by ${map.drift.allowed}%.${accepted.length === 0 ? '' : ' Accepted differences:'}
${accepted.map(([key, { max, why }]) => `\n- \`${key}\`, up to ${max}%: ${why}`).join('')}${accepted.length === 0 ? '' : '\n'}
${map.screens
  .map(
    (s) =>
      `## ${s.name}\n\n\`${s.path}\`${stepsText(s)}\n\n${SIZES.map((size) => table(s, size)).join('\n\n')}\n`,
  )
  .join('\n')}`;
}
