const path = require('node:path')
const { createRequire } = require('node:module')

const requireFromCwd = createRequire(path.join(process.cwd(), 'package.json'))
const jestDir = path.dirname(requireFromCwd.resolve('jest/package.json'))
const binPath = path.join(jestDir, 'bin', 'jest.js')
process.argv = [process.argv[0], binPath, ...process.argv.slice(2)]
require(binPath)
