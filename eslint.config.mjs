// ESLint: typescript-eslint's recommended rules and React's hooks rules,
// plus the architecture's boundaries (docs/ARCHITECTURE.md), so a wrong
// import fails the lint rather than a review.
import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'
import jsxA11y from 'eslint-plugin-jsx-a11y'
import globals from 'globals'
import { builtinRules } from 'eslint/use-at-your-own-risk'

const noRecovered = {
  group: ['**/recovered-from-claude-chat/**'],
  message: 'Port from recovered-from-claude-chat/; never import from it.'
}

// React's hooks that hold state or run effects, as an esquery regex: the
// presenter rule below refuses a call under one of these names.
const stateOrEffectHook = '/^use(State|Reducer|SyncExternalStore|Effect|LayoutEffect|InsertionEffect)$/'

// jsx-a11y's recommended rules, each lowered to a warning with its options kept
// and the ones it leaves off left off (P4.11, GAP-UI-11): the renderer's
// findings are counted in docs/06_Plan.md and cleared by P4.12, which makes
// them errors.
const a11yWarnings = Object.fromEntries(
  Object.entries(jsxA11y.flatConfigs.recommended.rules).map(([rule, setting]) => {
    const [level, ...options] = Array.isArray(setting) ? setting : [setting]
    return [rule, level === 'off' || level === 0 ? setting : ['warn', ...options]]
  })
)

export default tseslint.config(
  {
    ignores: ['node_modules/**', 'out/**', 'release/**', 'dist/**', 'coverage/**', 'test-results/**', 'recovered-from-claude-chat/**', 'docs/**']
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { ecmaVersion: 2023, sourceType: 'module' },
    rules: {
      '@typescript-eslint/no-empty-object-type': ['error', { allowInterfaces: 'always' }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      'no-restricted-imports': ['error', { patterns: [noRecovered] }],
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-console': 'off'
    }
  },
  // Node code: main, preload, shared, tools, tests, scripts and configs.
  {
    files: ['src/main/**', 'src/preload/**', 'src/shared/**', 'tools/**', 'scripts/**', 'e2e/**', 'tests/**', '*.config.*', 'eslint.config.mjs'],
    languageOptions: { globals: { ...globals.node } }
  },
  // The smoke test runs some functions inside the page (page.evaluate).
  {
    files: ['e2e/**'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } }
  },
  {
    files: ['postcss.config.js'],
    languageOptions: { sourceType: 'commonjs', globals: { ...globals.node } }
  },
  // The renderer: browser code, React hooks rules, and no reaching into main or Electron.
  {
    files: ['src/renderer/**/*.{ts,tsx}', 'tests/renderer/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.flat.recommended.rules,
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'electron', message: 'The renderer reaches the main process only through lib/api.ts.' },
            { name: 'better-sqlite3-multiple-ciphers', message: 'The renderer never touches the database.' }
          ],
          patterns: [
            noRecovered,
            { group: ['@main/*', '**/src/main/**'], message: 'The renderer never imports from the main process.' },
            { group: ['node:*'], message: 'The renderer has no Node APIs.' }
          ]
        }
      ]
    }
  },
  // Accessibility (P4.11): warnings until P4.12 clears them.
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    plugins: { 'jsx-a11y': jsxA11y },
    rules: a11yWarnings
  },
  // Only lib/api.ts talks to the bridge.
  {
    files: ['src/renderer/src/**/*.{ts,tsx}'],
    ignores: ['src/renderer/src/lib/api.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "MemberExpression[object.name='window'][property.name='aeterna']",
          message: 'Use lib/api.ts (invoke, useApiQuery, useApiMutation, onEvent); screens never touch window.aeterna.'
        }
      ]
    }
  },
  // Presenters (docs/03_UI_Spec.md §7.1): a *View.tsx takes props in and gives
  // callbacks out, so it reaches for no API, store or query library and holds
  // no state or effects (OD-2 strict). A components/ui primitive is held to
  // the same rules; its own ephemeral state and effects (a dialog's focus and
  // keys, a tooltip's open state, a toast's timer) live in its hook under
  // lib/design/, which it calls as its own container, as the owner decided
  // (OD-120 (a)). The rules flag only what these files call or import
  // themselves, and they read names as written. The import rule names lib/api
  // and the stores by their alias paths, so a relative path to either passes;
  // five such imports stand in components/ui until OD-121 is decided and
  // P3.170v widens the patterns (docs/06_Plan.md). The syntax rule names
  // React's state and effect hooks (P3.170w) where they are called under
  // their own names. tests/tools/presenter-rule.test.ts tries both on text.
  // Errors since P3.170 (R-06); the rules run under their own names so the
  // renderer's rules above keep their own paths, patterns and selector in
  // these files.
  {
    files: ['src/renderer/src/**/*View.tsx', 'src/renderer/src/components/ui/**/*.{ts,tsx}'],
    plugins: { presenter: { rules: { 'no-restricted-imports': builtinRules.get('no-restricted-imports'), 'no-restricted-syntax': builtinRules.get('no-restricted-syntax') } } },
    rules: {
      'presenter/no-restricted-imports': [
        'error',
        {
          paths: [
            { name: '@renderer/lib/api', message: 'A presenter takes data as props; the screen hook calls lib/api.ts.' },
            { name: 'zustand', message: 'A presenter holds no store; the screen hook owns it.' },
            { name: '@tanstack/react-query', message: 'A presenter takes data as props; the screen hook runs the queries.' }
          ],
          patterns: [
            { group: ['@renderer/stores/*'], message: 'A presenter holds no store; the container or screen hook reads it.' },
            { group: ['**/*State', '!**/EmptyState'], message: 'A screen store lives beside its hook and is never imported by a presenter.' }
          ]
        }
      ],
      'presenter/no-restricted-syntax': [
        'error',
        {
          selector: `CallExpression:matches([callee.name=${stateOrEffectHook}], [callee.property.name=${stateOrEffectHook}])`,
          message: 'A presenter holds no state or effects (OD-2 strict); move it into the screen hook and pass it in as props.'
        }
      ]
    }
  },
  // Main and preload never import the renderer; shared code imports neither side.
  {
    files: ['src/main/**', 'src/preload/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [noRecovered, { group: ['@renderer/*', '**/src/renderer/**'], message: 'Main and preload never import from the renderer.' }] }
      ]
    }
  },
  {
    files: ['src/shared/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [{ name: 'electron', message: 'Shared code runs in both processes; keep Electron out of it.' }],
          patterns: [
            noRecovered,
            { group: ['@main/*', '@renderer/*', '**/src/main/**', '**/src/renderer/**'], message: 'Shared code imports neither process.' }
          ]
        }
      ]
    }
  },
  // Contract files hold channel types, flags, constants, label maps and is… type
  // guards; anything that computes a business value lives in src/shared/domain
  // (docs/04_TRD.md §4.5). A contract passes on only a domain module's types
  // (export type * from, export type { … } from, import type); since P3.173 a
  // value re-export of one, or a value import from one that it could pass on,
  // is refused, so importers take the rules from @shared/domain.
  {
    files: ['src/shared/contracts/**/*.ts'],
    // import-dictionary.ts is the data dictionary the schema tests check against
    // the migrated tables; its lookups (tableSpec, columnLabel, maskValue, …)
    // read that table and belong with it, so it is the one exception.
    ignores: ['src/shared/contracts/import-dictionary.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'ExportNamedDeclaration > FunctionDeclaration[id.name!=/^is[A-Z]/]',
          message: 'Contracts hold types, flags, constants, labels and is… guards; put this function in src/shared/domain and re-export it (docs/04_TRD.md §4.5).'
        },
        {
          selector: 'ExportDefaultDeclaration > :matches(FunctionDeclaration, ArrowFunctionExpression, FunctionExpression)',
          message: 'Contracts hold types, flags, constants, labels and is… guards; put this function in src/shared/domain and re-export it (docs/04_TRD.md §4.5).'
        },
        {
          selector:
            'ExportNamedDeclaration > VariableDeclaration > VariableDeclarator[id.name!=/^is[A-Z]/][init.type=/^(ArrowFunctionExpression|FunctionExpression)$/]',
          message: 'Contracts hold types, flags, constants, labels and is… guards; put this function in src/shared/domain and import it from there (docs/04_TRD.md §4.5).'
        },
        {
          selector: 'ExportAllDeclaration[exportKind="value"][source.value=/(^|\\W)domain\\W/]',
          message: 'Contracts pass on only the types of src/shared/domain: write export type * from it, and import its rules from @shared/domain (docs/04_TRD.md §4.5).'
        },
        {
          selector: 'ExportNamedDeclaration[exportKind="value"][source.value=/(^|\\W)domain\\W/] > ExportSpecifier[exportKind="value"]',
          message: 'Contracts pass on only the types of src/shared/domain: re-export this with export type, or import it from @shared/domain where it is used (docs/04_TRD.md §4.5).'
        },
        {
          selector:
            'ImportDeclaration[importKind="value"][source.value=/(^|\\W)domain\\W/] > :matches(ImportSpecifier[importKind="value"], ImportDefaultSpecifier, ImportNamespaceSpecifier)',
          message: 'Contracts take only types from src/shared/domain (import type), so they cannot pass its rules on (docs/04_TRD.md §4.5).'
        }
      ]
    }
  },
  // Only the preload uses ipcRenderer.
  {
    files: ['src/**'],
    ignores: ['src/preload/**'],
    rules: {
      'no-restricted-properties': ['error', { object: 'ipcRenderer', message: 'Only src/preload/index.ts uses ipcRenderer.' }]
    }
  }
)
