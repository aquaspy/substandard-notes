import js from '@eslint/js'
import tsParser from '@typescript-eslint/parser'
import tsPlugin from '@typescript-eslint/eslint-plugin'
import prettierConfig from 'eslint-config-prettier/flat'
import prettierPlugin from 'eslint-plugin-prettier'
import globals from 'globals'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const baseIgnores = [
  '**/*.spec.ts',
  '**/*.d.ts',
  'node_modules/**',
  '**/dist/**',
  '**/coverage/**',
  '**/.test-build/**',
  '.yarn/**',
  '.git/**',
  '.github/**',
  '*.d.ts',
]

const commonRules = {
  'prettier/prettier': [
    'error',
    {
      singleQuote: true,
      trailingComma: 'all',
      printWidth: 120,
      semi: false,
    },
    {
      usePrettierrc: false,
    },
  ],
  '@typescript-eslint/no-explicit-any': 'warn',
  '@typescript-eslint/no-for-in-array': 'error',
  '@typescript-eslint/no-var-requires': 'error',
  '@typescript-eslint/prefer-as-const': 'error',
  '@typescript-eslint/no-array-constructor': 'error',
  '@typescript-eslint/no-duplicate-enum-values': 'error',
  '@typescript-eslint/restrict-template-expressions': 'error',
  '@typescript-eslint/no-unused-vars': [
    'error',
    {
      vars: 'all',
      args: 'after-used',
      ignoreRestSiblings: false,
      argsIgnorePattern: '^_',
      varsIgnorePattern: '^_',
    },
  ],
  '@typescript-eslint/no-floating-promises': ['error'],
  'block-scoped-var': 'error',
  'comma-dangle': ['error', 'always-multiline'],
  'eol-last': 'error',
  'no-confusing-arrow': 'error',
  'no-console': ['warn', { allow: ['warn', 'error'] }],
  'no-constructor-return': 'error',
  'no-duplicate-imports': 'error',
  'no-inline-comments': 'warn',
  'no-invalid-this': 'error',
  'no-multiple-empty-lines': ['error', { max: 1, maxEOF: 0 }],
  'no-return-assign': 'warn',
  'no-self-compare': 'error',
  'no-throw-literal': 0,
  'no-trailing-spaces': 'error',
  'no-unmodified-loop-condition': 'error',
  'no-unused-private-class-members': 'error',
  'object-curly-spacing': ['error', 'always'],
  'sort-imports': 'off',
  camelcase: 'off',
  curly: ['error', 'all'],
  quotes: ['error', 'single', { avoidEscape: true }],
  semi: ['error', 'never'],
}

export function createConfig(
  metaUrl,
  { project = './tsconfig.json', ignores = [], rules = {}, globals: extraGlobals = {}, plugins = {}, extraConfigs = [], browser = false } = {},
) {
  const packageDir = path.dirname(fileURLToPath(metaUrl))

  return [
    {
      ignores: [...baseIgnores, ...ignores],
    },
    js.configs.recommended,
    ...tsPlugin.configs['flat/recommended'],
    prettierConfig,
    {
      files: ['**/*.{js,jsx,mjs,cjs,ts,tsx}'],
      languageOptions: {
        parser: tsParser,
        parserOptions: {
          project,
          tsconfigRootDir: packageDir,
        },
        globals: {
          ...(browser ? globals.browser : {}),
          ...extraGlobals,
        },
      },
      plugins: {
        '@typescript-eslint': tsPlugin,
        prettier: prettierPlugin,
        ...plugins,
      },
      rules: {
        ...commonRules,
        ...rules,
      },
    },
    ...extraConfigs,
  ]
}
