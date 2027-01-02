import * as fs from 'fs'
import * as os from 'os'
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
const FREE_REQUIRE_WITH_SPECIFIER = /(?<![\w$.])require\s*\(\s*(['"])([^'"]+)\1\s*\)/g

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
  // Compile into a unique temp directory instead of the production
  // app/dist/javascripts/renderer output: in release.yml these tests run
  // after the production build and before packaging, and this test runs
  // with NODE_ENV=development, so writing to the prod output would
  // overwrite the production bundles (and their defines).
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sn-renderer-bundle-'))
  t.teardown(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  try {
    // Build only the preload/renderer configs from the prod config so the
    // test is deterministic with or without a prior full desktop build
    // (the main config copies the web dist, which this test must not need).
    // Those configs only use DefinePlugin (plus file-loader assets, which
    // webpack emits under output.path), so overriding output.path on a
    // clone is enough to keep every write inside tmpDir.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const prodConfig = require(path.join(desktopRoot, 'desktop.webpack.prod.js')) as (
      env: Record<string, never>,
    ) => webpack.Configuration[]
    const rendererConfigs = prodConfig({})
      .filter((config) => {
        const entry = config.entry as Record<string, string> | undefined
        return entry !== undefined && ('renderer' in entry || 'preload' in entry)
      })
      .map(
        (config) =>
          ({
            ...config,
            output: {
              ...config.output,
              path: tmpDir,
            },
          }) as webpack.Configuration,
      )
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
      const bundlePath = path.join(tmpDir, bundleName)
      t.true(fs.existsSync(bundlePath), `${bundleName} should have been built`)
      const bundle = fs.readFileSync(bundlePath, 'utf8')
      const freeRequires = bundle.match(FREE_REQUIRE) ?? []
      t.is(freeRequires.length, 0, `${bundleName} must not contain free require() calls`)
      t.false(bundle.includes('require("node:'), `${bundleName} must not require node: built-ins`)
    }

    const preloadPath = path.join(tmpDir, 'preload.js')
    t.true(fs.existsSync(preloadPath), 'preload.js should have been built')
    const preload = fs.readFileSync(preloadPath, 'utf8')
    t.true(preload.includes('require("electron")'), 'preload.js must require electron')
    const preloadRequireSpecifiers = [...preload.matchAll(FREE_REQUIRE_WITH_SPECIFIER)].map((match) => match[2])
    t.true(preloadRequireSpecifiers.length > 0, 'preload.js must contain a free require() call')
    t.true(
      preloadRequireSpecifiers.every((specifier) => specifier === 'electron'),
      `preload.js must only require "electron", got: ${preloadRequireSpecifiers.join(', ')}`,
    )
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

function listFilesRecursive(directory: string): string[] {
  const entries: string[] = []
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      entries.push(...listFilesRecursive(fullPath))
    } else {
      entries.push(fullPath)
    }
  }
  return entries
}

test('desktop build copies the web dist without source maps', async (t) => {
  t.timeout(600_000)

  const desktopRoot = findDesktopRoot(__dirname)
  const webDist = path.join(desktopRoot, '..', 'web', 'dist')
  if (!fs.existsSync(webDist)) {
    t.pass('web dist is not built; nothing to copy')
    return
  }

  // copy-webpack-plugin v14 ignored globOptions.ignore on the web dist copy,
  // leaking 9.1 MB of .map files into app/dist/web (and the app.asar). The
  // pattern now filters resource paths directly; this test builds the main
  // config into a temp dir and asserts no .map file is copied.
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sn-desktop-main-bundle-'))
  t.teardown(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const prodConfig = require(path.join(desktopRoot, 'desktop.webpack.prod.js')) as (
      env: Record<string, never>,
    ) => webpack.Configuration[]
    const mainConfig = prodConfig({}).find((config) => {
      const entry = config.entry as Record<string, string> | undefined
      return entry !== undefined && 'index' in entry
    })
    if (!mainConfig) {
      t.fail('prod config must include the main (index) config')
      return
    }
    const config = {
      ...mainConfig,
      output: {
        ...mainConfig.output,
        path: tmpDir,
      },
    } as webpack.Configuration

    await new Promise<void>((resolvePromise, reject) => {
      webpack(config, (error, stats) => {
        if (error) {
          reject(error)
        } else if (stats?.hasErrors()) {
          reject(new Error(stats.toString()))
        } else {
          resolvePromise()
        }
      })
    })

    const copiedWebDir = path.join(tmpDir, 'web')
    t.true(fs.existsSync(copiedWebDir), 'the web dist should have been copied')
    const copiedFiles = listFilesRecursive(copiedWebDir)
    t.true(copiedFiles.length > 0, 'the copied web dir must not be empty')
    const copiedMaps = copiedFiles.filter((file) => file.endsWith('.map'))
    t.deepEqual(copiedMaps, [], 'no .map file may be copied into the desktop build')

    const webDistMaps = listFilesRecursive(webDist).filter((file) => file.endsWith('.map'))
    if (webDistMaps.length > 0) {
      t.true(
        copiedFiles.length < listFilesRecursive(webDist).length,
        'source maps present in the web dist must have been excluded from the copy',
      )
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})
