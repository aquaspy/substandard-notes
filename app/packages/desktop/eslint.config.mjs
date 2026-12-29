import { createConfig } from '../../eslint.shared.mjs'

export default createConfig(import.meta.url, {
  ignores: ['@types/**', 'node_modules/**', 'dist/**'],
  rules: {
    'no-console': ['warn', { allow: ['warn', 'error'] }],
    '@typescript-eslint/no-var-requires': 'off',
    '@typescript-eslint/no-require-imports': 'off',
  },
  globals: {
    zip: 'readonly',
  },
})
