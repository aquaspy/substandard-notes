import { createConfig } from '../../eslint.shared.mjs'

export default createConfig(import.meta.url, { project: './lib/tsconfig.json' })
