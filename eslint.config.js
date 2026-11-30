// ESLint for the backend, the web and the native app's data code. Its findings are ratchets in
// tools/check.mjs (counted per rule against tools/check-baseline.json): fix the line, never disable
// the rule. React's hooks rules include the React Compiler's (set-state-in-effect, refs, purity…).
import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/_generated/**',
      'src/routeTree.gen.ts',
      'mobile/data/api.gen.ts',
      'mobile/app.contract.d.ts',
      '**/node_modules/**',
      '**/.exact/**',
      '**/target/**',
      '**/dist/**',
      '.output/**',
      '.wrangler/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ...reactHooks.configs.flat['recommended-latest'],
  },
  {
    files: ['src/routes/**/*.{ts,tsx}', 'src/components/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'react',
              importNames: ['useEffect', 'useLayoutEffect'],
              message:
                'useEffect is banned in product code. Derive the value during render; reset a form with key={…}; run a write in the event handler that caused it; or use a hook from src/lib/hooks/ (add one there, with a test, if none fits).',
            },
          ],
        },
      ],
    },
  },
);
