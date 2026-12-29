import reactHooks from 'eslint-plugin-react-hooks'
import { createConfig } from '../../eslint.shared.mjs'

export default createConfig(import.meta.url, {
  ignores: ['**/__mocks__/**', 'android/**', 'ios/**', 'html/**'],
  rules: {
    'no-console': 'warn',
    'react-hooks/rules-of-hooks': 'error',
    'react-hooks/exhaustive-deps': 'warn',
  },
  plugins: {
    'react-hooks': reactHooks,
  },
})
