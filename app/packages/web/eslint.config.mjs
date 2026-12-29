import reactHooks from 'eslint-plugin-react-hooks'
import { createConfig } from '../../eslint.shared.mjs'

export default createConfig(import.meta.url, {
  browser: true,
  ignores: ['**/__mocks__/**'],
  globals: {
    __WEB_VERSION__: 'readonly',
  },
  plugins: {
    'react-hooks': reactHooks,
  },
  rules: {
    'react-hooks/rules-of-hooks': 'error',
    'react-hooks/exhaustive-deps': 'warn',
  },
})
