#!/usr/bin/env node
/**
 * Attributes minified bytes to source modules using the production source map.
 *
 * Usage:
 *   node scripts/perf/bundle-report.mjs [--map app/packages/web/dist/app.js.map] [--top 25] [--json]
 *
 * The number per module is generated JavaScript, not source bytes. It sums the
 * generated column spans between mapping segments, so it approximates how many
 * minified characters each module contributes to app.js.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, '../..')
const require = createRequire(path.join(REPO, 'app/package.json'))
const { SourceMapConsumer } = require('source-map')

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .join(' ')
    .split('--')
    .filter(Boolean)
    .map((chunk) => {
      const [key, ...rest] = chunk.trim().split(/\s+/)
      return [key, rest[0] ?? true]
    }),
)

const MAP = path.resolve(String(args.map || path.join(REPO, 'app/packages/web/dist/app.js.map')))
const GENERATED = MAP.replace(/\.map$/, '')
const TOP = Number(args.top || 25)

const raw = JSON.parse(fs.readFileSync(MAP, 'utf8'))
const generatedLines = fs.readFileSync(GENERATED, 'utf8').split('\n')
const consumer = new SourceMapConsumer(raw)

const segmentsByLine = new Map()
consumer.eachMapping((mapping) => {
  if (!mapping.source) return
  if (!segmentsByLine.has(mapping.generatedLine)) segmentsByLine.set(mapping.generatedLine, [])
  segmentsByLine.get(mapping.generatedLine).push({ column: mapping.generatedColumn, source: mapping.source })
})

const bytesBySource = new Map()
for (const [line, segments] of segmentsByLine) {
  segments.sort((a, b) => a.column - b.column)
  const lineLength = generatedLines[line - 1]?.length ?? 0
  for (let i = 0; i < segments.length; i++) {
    const start = segments[i].column
    const end = i + 1 < segments.length ? segments[i + 1].column : lineLength
    const size = Math.max(0, end - start)
    if (!size) continue
    bytesBySource.set(segments[i].source, (bytesBySource.get(segments[i].source) || 0) + size)
  }
}

const APP_PACKAGES = new Set([
  'snjs',
  'services',
  'models',
  'utils',
  'api',
  'encryption',
  'features',
  'i18n',
  'responses',
  'ui-services',
])

function bucket(source) {
  const clean = source.replace(/^webpack:\/\//, '')
  if (clean.startsWith('webpack/')) return 'webpack-runtime'
  if (clean.startsWith('web/')) return 'web'
  const [first, second] = clean.split('/')
  if (first.startsWith('@')) return `${first}/${second}`
  if (APP_PACKAGES.has(first)) return `packages/${first}`
  return first
}

const byBucket = new Map()
let total = 0
for (const [source, size] of bytesBySource) {
  if (size <= 0) continue
  const key = bucket(source)
  byBucket.set(key, (byBucket.get(key) || 0) + size)
  total += size
}

const rows = [...byBucket.entries()].sort((a, b) => b[1] - a[1]).slice(0, TOP)
const report = {
  map: MAP,
  generatedBytes: total,
  buckets: rows.map(([name, bytes]) => ({ name, bytes, share: Math.round((bytes / total) * 1000) / 10 })),
  modules: [...bytesBySource.entries()]
    .filter(([, size]) => size > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, TOP)
    .map(([source, bytes]) => ({ source: source.replace(/^webpack:\/\/[^/]+\//, ''), bytes })),
}

if (args.json) {
  console.log(JSON.stringify(report, null, 2))
} else {
  console.log(`generated characters attributed: ${(total / 1024).toFixed(0)} KiB from ${MAP}`)
  console.log('')
  console.log('top buckets')
  for (const row of report.buckets) {
    console.log(`${String(row.bytes).padStart(8)}  ${String(row.share).padStart(5)}%  ${row.name}`)
  }
  console.log('')
  console.log('top modules')
  for (const row of report.modules) {
    console.log(`${String(row.bytes).padStart(8)}  ${row.source}`)
  }
}
