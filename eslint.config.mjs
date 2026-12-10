import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

const rules = {
  // Hook events, trace records and settings files are untrusted JSON read as `any` and checked by hand.
  '@typescript-eslint/no-explicit-any': 'off',
  // The code base uses `cond && call()` and deliberately swallows errors that must never reach the agent or the user.
  '@typescript-eslint/no-unused-expressions': ['error', { allowShortCircuit: true }],
  'no-empty': ['error', { allowEmptyCatch: true }],
};

export default defineConfig(
  { ignores: ['dist/', '.test-build/', 'coverage/', 'node_modules/'] },
  js.configs.recommended,
  tseslint.configs.recommended,
  { rules },
  // The .mjs scripts run in Node and use its globals.
  { files: ['scripts/**/*.mjs'], languageOptions: { globals: { process: 'readonly' } } },
);
