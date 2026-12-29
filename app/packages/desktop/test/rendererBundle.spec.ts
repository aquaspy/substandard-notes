import * as fs from 'fs'
import * as path from 'path'
import test from 'ava'
import webpack from 'webpack'

// A free require() call (as opposed to a property access such as
// `nt.require("util")` in lodash feature detection) throws
// "require is not defined" in the sandboxed renderer, which loads the
// bundle with nodeIntegration disabled. The renderer and buffer-polyfill
// bundles must therefore contain none; the preload legitimately requires
// electron.
const FREE_REQUIRE = /(?<![\w$.])require\s*\(/g

function findDesktopRoot(startDirectory: string): string {
  let directory = startDirectory
  for (;;) {
    if (fs.existsSync(path.join(directory, 'desktop.webpack.prod.js'))) {
      return directory
    }
    const parentDirectory = path.dirname(directory)
    if (parentDirectory === directory) {
      throw new Error('Could not locate desktop package root')
    }
    directory = parentDirectory
  }
}

test('renderer bundles contain no free require calls', async (t) => {
  t.timeout(600_000)

  const desktopRoot = findDesktopRoot(__dirname)
  const outputDirectory = path.join(desktopRoot, 'app', 'dist', 'javascripts', 'renderer')

  // Build only the preload/renderer configs from the prod config so the
  // test is deterministic with or without a prior full desktop build
  // (the main config copies the web dist, which this test must not need).
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const prodConfig = require(path.join(desktopRoot, 'desktop.webpack.prod.js')) as (
    env: Record<string, never>,
  ) => webpack.Configuration[]
  const rendererConfigs = prodConfig({}).filter((config) => {
    const entry = config.entry as Record<string, string> | undefined
    return entry !== undefined && ('renderer' in entry || 'preload' in entry)
  })
  t.true(rendererConfigs.length > 0, 'prod config must include a renderer/preload config')

  await new Promise<void>((resolvePromise, reject) => {
    webpack(rendererConfigs, (error, stats) => {
      if (error) {
        reject(error)
      } else if (stats?.hasErrors()) {
        reject(new Error(stats.toString()))
      } else {
        resolvePromise()
      }
    })
  })

  for (const bundleName of ['renderer.js', 'buffer-polyfill.js'] as const) {
    const bundlePath = path.join(outputDirectory, bundleName)
    t.true(fs.existsSync(bundlePath), `${bundleName} should have been built`)
    const bundle = fs.readFileSync(bundlePath, 'utf8')
    const freeRequires = bundle.match(FREE_REQUIRE) ?? []
    t.is(freeRequires.length, 0, `${bundleName} must not contain free require() calls`)
    t.false(bundle.includes('require("node:'), `${bundleName} must not require node: built-ins`)
  }

  const preloadPath = path.join(outputDirectory, 'preload.js')
  t.true(fs.existsSync(preloadPath), 'preload.js should have been built')
  const preload = fs.readFileSync(preloadPath, 'utf8')
  t.true(preload.includes('require("electron")'), 'preload.js must require electron')
})
