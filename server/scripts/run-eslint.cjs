const path = require('node:path')

const eslintDir = path.dirname(require.resolve('eslint/package.json'))
const binPath = path.join(eslintDir, 'bin', 'eslint.js')
process.argv = [process.argv[0], binPath, ...process.argv.slice(2)]
require(binPath)
