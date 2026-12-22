import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

const banImports = (group, message, ...more) => ({
  'no-restricted-imports': ['error', { patterns: [{ group, message }, ...more] }],
});

const WEB_BAN = [
  ['@finance/api', '@finance/api/*'],
  'The web app talks to the API over HTTP; shared code belongs in @finance/core.',
];

/** A class that only a shared part writes, and the part to use in its place. */
const banClass = (classes, part) => ({
  selector: `JSXAttribute[name.name='className'] > Literal[value='${classes}']`,
  message: `Use ${part}. See docs/design/components.md.`,
});

// The layers: core imports neither app and does no I/O; the web app and the API meet only in core.
export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.data/**',
      'apps/web/public/**',
      // Reports and copies that the checks make.
      '**/{coverage,reports,.stryker-tmp,test-results,playwright-report}/**',
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  prettier,
  {
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['packages/core/src/**'],
    rules: banImports(
      ['node:*', '@finance/*'],
      'core has no I/O and imports no other package of this repository.',
    ),
  },
  {
    files: ['apps/api/src/**'],
    rules: {
      ...banImports(['@finance/web', '@finance/web/*'], 'The API never imports the web app.'),
      // Log through src/log.ts, so nothing private reaches the log by accident.
      'no-console': 'error',
    },
  },
  {
    // The log itself, and the commands that talk to a terminal.
    files: ['apps/api/src/{log,main,db/migrate,auth/set-password}.ts'],
    rules: { 'no-console': 'off' },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...banImports(...WEB_BAN),
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
    },
  },
  {
    // Screens are put together from the shared parts, not from the markup inside them.
    files: ['apps/web/src/screens/**'],
    rules: {
      ...banImports(
        ...WEB_BAN,
        { group: ['**/components/PageHeader'], message: 'Use components/Screen.' },
        {
          group: ['**/components/BottomSheet', '**/components/useModal'],
          message: 'Use components/Sheet, or components/ConfirmSheet to ask first.',
        },
      ),
      'no-restricted-syntax': [
        'error',
        banClass('text-amount split-line__amount', 'MoneyRow or Figure'),
        banClass('split-line link-row value-row', 'ButtonRow'),
        banClass('form-actions', 'SaveBar'),
        {
          selector: "JSXAttribute[name.name='type'] > Literal[value='date']",
          message: 'Use DateRow. See docs/design/components.md.',
        },
      ],
    },
  },
);
