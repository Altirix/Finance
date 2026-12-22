// Module graph rules. Run: pnpm depcruise
// ESLint checks import specifiers as written (eslint.config.js). This checks the resolved graph:
// what each file really loads, after re-exports and package entry points.

/** Files of one workspace package, by its folder. */
const pkg = (folder) => `^${folder}/src/`;

export default {
  forbidden: [
    {
      name: 'no-runtime-cycle',
      comment:
        'Two modules that load each other at run time: the load order decides which one sees ' +
        'the other half-built. Type-only imports do not count, they vanish at build.',
      severity: 'error',
      from: {},
      to: { circular: true, viaOnly: { dependencyTypesNot: ['type-only'] } },
    },
    {
      name: 'core-imports-no-workspace-package',
      severity: 'error',
      from: { path: pkg('packages/core') },
      to: { path: '^(apps|packages)/', pathNot: pkg('packages/core') },
    },
    {
      name: 'apps-meet-only-in-core',
      severity: 'error',
      from: { path: '^apps/([^/]+)/src/' },
      to: { path: '^apps/', pathNot: '^apps/$1/' },
    },
    {
      name: 'components-no-screens',
      comment: 'Screens use components, never the other way round.',
      severity: 'error',
      from: { path: '^apps/web/src/components/' },
      to: { path: '^apps/web/src/screens/', dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'app-source-no-dev-dependency',
      comment: 'A server installs no devDependencies, and the browser would download one.',
      severity: 'error',
      from: { path: '^(apps|packages)/[^/]+/src/' },
      to: { dependencyTypes: ['npm-dev'], dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'import-resolves',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(^|/)(test|dist|coverage)/' },
    parser: 'swc',
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.base.json' },
    combinedDependencies: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.json'],
    },
  },
};
