#!/usr/bin/env node
/**
 * Reproducible baseline for the Substandard Notes web client.
 *
 * Measures what the container actually serves, then the cold-start path in
 * Chromium against a real account on the real server. Output is a small JSON
 * file that can be diffed between commits.
 *
 * Usage:
 *   npm ci --prefix scripts/perf
 *   node scripts/perf/measure-web.mjs --label baseline
 *   node scripts/perf/measure-web.mjs --label after-pr2 --out /tmp/opencode/perf/after-pr2.json
 *
 * Options:
 *   --base <url>       default http://localhost:8080 (or PERF_BASE_URL)
 *   --dist <path>      local dist directory, default app/packages/web/dist
 *   --out <path>       default scripts/perf/baseline.json
 *   --label <name>     free-form label stored in the report
 *   --runs <n>         browser samples, default 3
 *   --idle-ms <n>      idle wait before RSS, default 60000
 *   --chrome <path>    default /usr/bin/chromium (or CHROME_PATH)
 *   --assets-only      skip registration and browser sampling
 *   --email <address>  reuse an existing test account instead of registering
 */
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, '../..')

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (!arg.startsWith('--')) continue
    const [key, inline] = arg.slice(2).split('=')
    if (inline !== undefined) {
      out[key] = inline
    } else if (argv[i + 1] && !argv[i + 1].startsWith('--')) {
      out[key] = argv[++i]
    } else {
      out[key] = true
    }
  }
  return out
}

const args = parseArgs(process.argv.slice(2))
const BASE = String(args.base || process.env.PERF_BASE_URL || 'http://localhost:8080')
const DIST = path.resolve(String(args.dist || path.join(REPO, 'app/packages/web/dist')))
const OUT = path.resolve(String(args.out || path.join(HERE, 'baseline.json')))
const LABEL = String(args.label || 'unlabeled')
const RUNS = Number(args.runs || 3)
const IDLE_MS = Number(args['idle-ms'] || 60000)
const CHROME = String(args.chrome || process.env.CHROME_PATH || '/usr/bin/chromium')
const ASSETS_ONLY = Boolean(args['assets-only'])
const PASSWORD = 'TestPassw0rd!2026'
const NOTE_MARKER = 'perf baseline note'
const BASE_URL = new URL(BASE)

if (BASE_URL.protocol !== 'http:') {
  throw new Error(`only http:// bases are supported by this harness, got ${BASE}`)
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  if (!sorted.length) return null
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function summarize(values) {
  const clean = values.filter((v) => Number.isFinite(v))
  if (!clean.length) return null
  return {
    median: Math.round(median(clean) * 1000) / 1000,
    min: Math.round(Math.min(...clean) * 1000) / 1000,
    max: Math.round(Math.max(...clean) * 1000) / 1000,
    count: clean.length,
  }
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex')
}

function request(pathname, headers) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: BASE_URL.hostname,
        port: BASE_URL.port || 80,
        path: pathname,
        method: 'GET',
        headers: { 'cache-control': 'no-cache', ...headers },
      },
      (res) => {
        const chunks = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('error', reject)
        res.on('end', () => {
          const body = Buffer.concat(chunks)
          let decoded = body
          if (res.headers['content-encoding'] === 'gzip') decoded = zlib.gunzipSync(body)
          if (res.headers['content-encoding'] === 'br') decoded = zlib.brotliDecompressSync(body)
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body,
            decoded,
          })
        })
      },
    )
    req.on('error', reject)
    req.end()
  })
}

async function walk(dir, prefix = '') {
  const entries = await fsp.readdir(dir, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    const rel = path.posix.join(prefix, entry.name)
    if (entry.isDirectory()) {
      files.push(...(await walk(path.join(dir, entry.name), rel)))
    } else if (entry.isFile()) {
      files.push(rel)
    }
  }
  return files
}

async function measureAssets() {
  if (!fs.existsSync(DIST)) throw new Error(`dist not found at ${DIST}`)

  const all = await walk(DIST)
  const served = all
    .filter((rel) => !rel.endsWith('.map') && !rel.endsWith('.LICENSE.txt'))
    .sort()

  const files = []
  for (const rel of served) {
    const local = await fsp.readFile(path.join(DIST, rel))
    const urlPath = `/${rel.split(path.sep).join('/')}`
    const record = {
      path: urlPath,
      localBytes: local.length,
      localSha256: sha256(local),
      localGzipBytes: zlib.gzipSync(local, { level: 9 }).length,
      localBrotliBytes: zlib.brotliCompressSync(local).length,
      wire: {},
    }
    for (const encoding of ['identity', 'gzip', 'br']) {
      try {
        const started = process.hrtime.bigint()
        const res = await request(urlPath, { 'accept-encoding': encoding })
        const ms = Number(process.hrtime.bigint() - started) / 1e6
        record.wire[encoding] = {
          status: res.status,
          bytes: res.body.length,
          contentEncoding: res.headers['content-encoding'] || 'identity',
          etag: res.headers.etag || null,
          cacheControl: res.headers['cache-control'] || null,
          vary: res.headers.vary || null,
          sha256: sha256(res.decoded),
          matchesLocal: sha256(res.decoded) === record.localSha256,
          durationMs: Math.round(ms * 1000) / 1000,
        }
      } catch (error) {
        record.wire[encoding] = { error: String(error) }
      }
    }
    files.push(record)
  }

  const totals = { localBytes: 0, identity: 0, gzip: 0, br: 0 }
  for (const file of files) {
    totals.localBytes += file.localBytes
    for (const encoding of ['identity', 'gzip', 'br']) {
      if (file.wire[encoding] && !file.wire[encoding].error) totals[encoding] += file.wire[encoding].bytes
    }
  }

  const app = files.find((f) => f.path === '/app.js')
  const conditional = await conditionalProbe('/app.js', app?.wire.identity?.etag)

  return {
    dist: DIST,
    fileCount: files.length,
    totals,
    appJs: app
      ? {
          localBytes: app.localBytes,
          identity: app.wire.identity?.bytes ?? null,
          gzip: app.wire.gzip?.bytes ?? null,
          br: app.wire.br?.bytes ?? null,
          gzipRatio: app.wire.gzip?.bytes ? Math.round((app.wire.gzip.bytes / app.localBytes) * 10000) / 100 : null,
          brRatio: app.wire.br?.bytes ? Math.round((app.wire.br.bytes / app.localBytes) * 10000) / 100 : null,
          etag: app.wire.identity?.etag ?? null,
          cacheControl: app.wire.identity?.cacheControl ?? null,
          vary: app.wire.identity?.vary ?? null,
          servedMatchesDist: Boolean(app.wire.identity?.matchesLocal),
        }
      : null,
    conditional,
    files,
  }
}

async function conditionalProbe(urlPath, etag) {
  if (!etag) return { tested: false }
  try {
    const res = await request(urlPath, { 'if-none-match': etag })
    return {
      tested: true,
      etag,
      status: res.status,
      bytes: res.body.length,
      ok: res.status === 304,
    }
  } catch (error) {
    return { tested: true, etag, error: String(error), ok: false }
  }
}

function environment() {
  let commit = null
  let dirty = null
  try {
    commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).trim()
    dirty = execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: REPO, encoding: 'utf8' }).trim().length > 0
  } catch {
    // not a git checkout
  }
  let chromiumVersion = null
  try {
    chromiumVersion = execFileSync(CHROME, ['--version'], { encoding: 'utf8' }).trim()
  } catch {
    // not fatal, recorded as null
  }
  const cpus = os.cpus()
  return {
    timestamp: new Date().toISOString(),
    label: LABEL,
    baseUrl: BASE,
    commit,
    dirty,
    node: process.version,
    chromium: chromiumVersion,
    chromePath: CHROME,
    os: `${os.platform()} ${os.release()} ${os.arch()}`,
    cpu: cpus[0]?.model ?? 'unknown',
    cores: cpus.length,
    totalMemBytes: os.totalmem(),
    loadAverage: os.loadavg(),
    dockerHost: process.env.DOCKER_HOST || 'default',
  }
}

// ---------------------------------------------------------------------------
// Browser sampling
// ---------------------------------------------------------------------------

const forbiddenUiText = /\b(super|files?|folders?|listed|clipper|moments|vaults?|upgrade|plans?|markdown|sheets)\b/i

function attachLogs(page, sink) {
  page.on('console', (msg) => sink.push(`[console:${msg.type()}] ${msg.text()}`))
  page.on('pageerror', (error) => sink.push(`[pageerror] ${error.message}`))
  page.on('requestfailed', (request) => sink.push(`[requestfailed] ${request.method()} ${request.url()} ${request.failure()?.errorText}`))
}

async function dismissSpotlight(page) {
  const notNow = page.locator('button:visible', { hasText: 'Not now' })
  if (await notNow.count()) {
    await notNow.first().click()
    await page.waitForTimeout(250)
  }
}

async function openAccountMenu(page) {
  const menu = page.locator('footer button[aria-haspopup="true"]').first()
  if (await menu.count()) {
    if ((await menu.getAttribute('aria-expanded')) !== 'true') await menu.click()
  } else {
    await page.locator('button[aria-haspopup="true"]').first().click()
  }
  await page.waitForTimeout(350)
}

async function waitForEditor(page, marker, timeout = 90000) {
  await page.waitForFunction(
    (expected) => {
      const editor = document.querySelector('#note-text-editor')
      return Boolean(editor && typeof editor.value === 'string' && editor.value.includes(expected))
    },
    marker,
    { timeout },
  )
}

async function registerAccount(page, email) {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForTimeout(700)
  await dismissSpotlight(page)
  await openAccountMenu(page)
  if (!(await page.locator('button:visible', { hasText: 'Create free account' }).count())) {
    await openAccountMenu(page)
  }
  await page.locator('button:visible', { hasText: 'Create free account' }).first().click()
  await page.waitForTimeout(300)
  await page.locator('input[type="email"]:visible').fill(email)
  await page.locator('input[type="password"]:visible').fill(PASSWORD)
  await page.locator('button:visible', { hasText: /^Next$/ }).first().click()
  await page.waitForTimeout(300)
  await page.locator('input[placeholder="Confirm password"]:visible').fill(PASSWORD)
  await page.locator('button:visible', { hasText: 'Create account & sign in' }).first().click()
  await page.waitForTimeout(4500)
}

async function signIn(page, email) {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForTimeout(700)
  await dismissSpotlight(page)
  await openAccountMenu(page)
  await page.locator('button:visible', { hasText: /^Sign in$/ }).last().click()
  await page.waitForTimeout(300)
  await page.locator('input[type="email"]:visible').fill(email)
  await page.locator('input[type="password"]:visible').fill(PASSWORD)
  await page.locator('button:visible', { hasText: /^Sign in$/ }).last().click()
  await page.waitForTimeout(4500)
}

async function createSeedNote(page) {
  const existing = page.locator('#note-text-editor')
  if (await existing.count()) {
    const value = await existing.inputValue()
    if (value.includes(NOTE_MARKER)) return
  }
  await page.locator('button[aria-label^="Create a new note"]').first().click()
  await page.waitForTimeout(1000)
  await page.locator('#note-text-editor').fill(`${NOTE_MARKER} ${Date.now()}\nsecond line for a realistic payload`)
  await page.waitForTimeout(2500)
}

function processTreeRss(rootPid) {
  const children = new Map()
  for (const entry of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue
    try {
      const stat = fs.readFileSync(`/proc/${entry}/stat`, 'utf8')
      const close = stat.lastIndexOf(')')
      const fields = stat.slice(close + 2).split(' ')
      const ppid = Number(fields[1])
      if (!children.has(ppid)) children.set(ppid, [])
      children.get(ppid).push(Number(entry))
    } catch {
      // process disappeared
    }
  }
  let total = 0
  const stack = [rootPid]
  let processes = 0
  while (stack.length) {
    const pid = stack.pop()
    try {
      const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8')
      const match = status.match(/VmRSS:\s+(\d+)\s+kB/)
      if (match) {
        total += Number(match[1]) * 1024
        processes++
      }
    } catch {
      continue
    }
    for (const child of children.get(pid) || []) stack.push(child)
  }
  return { rssBytes: total, processes }
}

function findBrowserPid(userDataDir) {
  for (const entry of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue
    try {
      const cmd = fs.readFileSync(`/proc/${entry}/cmdline`, 'utf8')
      if (cmd.includes(userDataDir) && cmd.includes('--remote-debugging-pipe')) return Number(entry)
    } catch {
      // process disappeared
    }
  }
  return null
}

async function sampleBrowser({ chromium, storageState, index }) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `substandard-notes-perf-${index}-`))
  const logs = []
  const context = await chromium.launchPersistentContext(userDataDir, {
    executablePath: CHROME,
    headless: true,
    acceptDownloads: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  })
  // launchPersistentContext ignores storageState, so restore the session by hand.
  if (storageState?.cookies?.length) await context.addCookies(storageState.cookies)
  for (const origin of storageState?.origins ?? []) {
    if (!origin.localStorage.length) continue
    await context.addInitScript(
      ({ expectedOrigin, entries }) => {
        if (location.origin !== expectedOrigin) return
        for (const [key, value] of entries) {
          try {
            localStorage.setItem(key, value)
          } catch {
            // storage can be unavailable before the first document
          }
        }
      },
      { expectedOrigin: origin.origin, entries: origin.localStorage.map((entry) => [entry.name, entry.value]) },
    )
  }
  const page = context.pages()[0] || (await context.newPage())
  attachLogs(page, logs)

  const browserPid = findBrowserPid(userDataDir)
  const cdp = await context.newCDPSession(page)
  await cdp.send('Performance.enable')

  const started = Date.now()
  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  await waitForEditor(page, NOTE_MARKER)
  const startupMs = Date.now() - started
  const inPageMs = await page.evaluate(() => performance.now())
  const nav = await page.evaluate(() => {
    const entry = performance.getEntriesByType('navigation')[0]
    return entry
      ? {
          responseEnd: Math.round(entry.responseEnd * 1000) / 1000,
          domContentLoaded: Math.round(entry.domContentLoadedEventEnd * 1000) / 1000,
          loadEvent: Math.round(entry.loadEventEnd * 1000) / 1000,
          transferSize: entry.transferSize,
          encodedBodySize: entry.encodedBodySize,
        }
      : null
  })

  const metrics = await cdp.send('Performance.getMetrics')
  const metric = (name) => metrics.metrics.find((m) => m.name === name)?.value ?? null
  const jsHeapBytes = metric('JSHeapUsedSize')

  const uiText = await page.locator('body').innerText()
  const uiLeaks = uiText
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && forbiddenUiText.test(line))

  // Sync latency: time a POST /api/v1/items triggered by an edit.
  await cdp.send('Network.enable')
  const requests = new Map()
  cdp.on('Network.requestWillBeSent', (event) => {
    if (event.request.method === 'POST' && event.request.url.includes('/api/v1/items')) {
      requests.set(event.requestId, event.timestamp)
    }
  })
  let syncMs = null
  let syncTimer
  const syncResponse = new Promise((resolve) => {
    syncTimer = setTimeout(() => resolve(null), 30000)
    syncTimer.unref?.()
    cdp.on('Network.loadingFinished', (event) => {
      const at = requests.get(event.requestId)
      if (at === undefined) return
      requests.delete(event.requestId)
      resolve(Math.round((event.timestamp - at) * 1e6) / 1000)
    })
  })
  const current = await page.locator('#note-text-editor').inputValue()
  await page.locator('#note-text-editor').fill(`${current}\nsample ${Date.now()}`)
  syncMs = await syncResponse
  clearTimeout(syncTimer)

  await page.waitForTimeout(IDLE_MS)
  const rss = browserPid ? processTreeRss(browserPid) : { rssBytes: null, processes: null }

  await context.close()
  fs.rmSync(userDataDir, { recursive: true, force: true })

  return {
    startupMs,
    inPageMs: Math.round(inPageMs * 1000) / 1000,
    navigation: nav,
    jsHeapBytes,
    syncMs,
    rssBytes: rss.rssBytes,
    rssProcesses: rss.processes,
    uiLeaks,
    logs: logs.slice(-40),
  }
}

async function main() {
  const report = {
    schema: 1,
    environment: environment(),
    assets: await measureAssets(),
    samples: [],
  }

  if (!ASSETS_ONLY) {
    const { chromium } = await import('playwright-core')
    const browser = await chromium.launch({
      executablePath: CHROME,
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    })
    let email = typeof args.email === 'string' ? args.email : null
    const setupContext = await browser.newContext({ acceptDownloads: true })
    const setupPage = await setupContext.newPage()
    const setupLogs = []
    attachLogs(setupPage, setupLogs)
    if (!email) {
      email = `perf+${Date.now()}@example.com`
      await registerAccount(setupPage, email)
    } else {
      await signIn(setupPage, email)
    }
    await waitForEditor(setupPage, '', 60000).catch(() => {})
    await createSeedNote(setupPage)
    const storageState = await setupContext.storageState()
    await setupContext.close()
    await browser.close()
    report.account = { email, reused: Boolean(args.email) }

    for (let i = 0; i < RUNS; i++) {
      const sample = await sampleBrowser({ chromium, storageState, index: i })
      sample.run = i + 1
      report.samples.push(sample)
      console.error(`sample ${i + 1}/${RUNS}: startup ${sample.startupMs} ms, heap ${sample.jsHeapBytes}, rss ${sample.rssBytes}`)
    }
  }

  report.summary = {
    startupMs: summarize(report.samples.map((s) => s.startupMs)),
    jsHeapBytes: summarize(report.samples.map((s) => s.jsHeapBytes)),
    syncMs: summarize(report.samples.map((s) => s.syncMs)),
    rssBytes: summarize(report.samples.map((s) => s.rssBytes)),
  }

  if (args.compact) {
    delete report.assets.files
    if (report.account) report.account.email = 'redacted'
    for (const sample of report.samples) delete sample.logs
  }

  await fsp.mkdir(path.dirname(OUT), { recursive: true })
  await fsp.writeFile(OUT, `${JSON.stringify(report, null, 2)}\n`)
  console.log(JSON.stringify({ out: OUT, environment: report.environment, summary: report.summary }, null, 2))
}

await main()
