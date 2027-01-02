#!/usr/bin/env node
/**
 * Compiles scripts/perf/benchmark-core.ts to scripts/perf/dist/benchmark-core.js.
 *
 * The compiled file is injected by measure-desktop-0.8.mjs into the Electron
 * renderer via CDP addInitScript, before any application script runs. The
 * source is intentionally self-contained (no imports) so the output is a
 * single classic script that defines window.__SN_DOM_BENCH__.
 *
 * Usage: node scripts/perf/build-benchmark-core.mjs
 */
import { build } from 'esbuild'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))

await build({
  entryPoints: [path.join(HERE, 'benchmark-core.ts')],
  outfile: path.join(HERE, 'dist', 'benchmark-core.js'),
  bundle: true,
  format: 'iife',
  target: 'chrome130',
  minify: false,
  sourcemap: false,
  logLevel: 'info',
})
