import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';

const tsconfigRootDir = dirname(fileURLToPath(import.meta.url));

export default tseslint.config(
  {
    ignores: ['coverage', 'dist', 'dist-types', '**/dist', '**/dist-types'],
  },
  {
    files: ['apps/**/*.{ts,tsx}', 'packages/**/*.{ts,tsx}'],
    ignores: [
      'apps/**/tests/**/*.{ts,tsx}',
      'packages/**/tests/**/*.{ts,tsx}',
      '**/__tests__/**/*.{ts,tsx}',
      '**/*.{test,spec}.{ts,tsx}',
    ],
    extends: [js.configs.recommended, ...tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      ecmaVersion: 'latest',
      globals: {
        ...globals.browser,
        ...globals.node,
      },
      parserOptions: {
        projectService: {
          // `core` and `runtime` are composite builds rooted at `src`, so their
          // own `vitest.config.ts` cannot join their tsconfig without breaking
          // `rootDir` — and a file in no project is a parsing *error* here, not
          // a skipped one. The default project lints them on their own.
          allowDefaultProject: ['packages/*/vitest.config.ts'],
        },
        tsconfigRootDir,
      },
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { fixStyle: 'separate-type-imports', prefer: 'type-imports' },
      ],
      '@typescript-eslint/require-await': 'off',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      'no-console': ['error', { allow: ['error', 'info', 'warn'] }],
      'react-refresh/only-export-components': ['error', { allowConstantExport: true }],
    },
  },
  {
    // Outside core, a game changes only through its referee, and what a player
    // may do is read only from the referee's record. Every way round it has
    // been taken before: the online seat re-derived the cube from canDouble and
    // offered it through a dropped connection, the local game guarded each
    // action by hand. Tests are left free to build the positions they need.
    files: ['apps/web/src/**/*.{ts,tsx}', 'packages/backgammon-runtime/src/**/*.ts'],
    ignores: ['**/*.{test,spec}.{ts,tsx}', 'apps/web/src/testing/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@backgammon/core',
              importNames: [
                'applyAiTurn',
                'applyLegalMove',
                'applyMove',
                'applyRoll',
                'offerDouble',
                'playMove',
                'respondDouble',
                'roll',
                'undoMove',
              ],
              message: 'Change a game through playAction, so the referee rules on who is asking.',
            },
            {
              name: '@backgammon/core',
              importNames: ['canDouble', 'canUndo', 'currentLegalMoves', 'isLegalMove', 'legalMoves'],
              message: "Read what a player may do from allowedFor, the referee's one record of it.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/*/{vite,vitest}.config.ts'],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 'latest',
      globals: globals.node,
    },
  },
  {
    files: [
      'apps/**/tests/**/*.{ts,tsx}',
      'packages/**/tests/**/*.{ts,tsx}',
      '**/__tests__/**/*.{ts,tsx}',
      '**/*.{test,spec}.{ts,tsx}',
    ],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 'latest',
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    rules: {
      '@typescript-eslint/unbound-method': 'off',
    },
  },
);
