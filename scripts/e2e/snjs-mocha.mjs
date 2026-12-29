#!/usr/bin/env node
/**
 * Runs the legacy snjs mocha browser suite headlessly with local builds only.
 *
 * It starts a disposable home-server on port 3123 with a fresh SQLite database,
 * serves the snjs mocha page and fixed local vendor files, blocks all non-local
 * browser requests and reports every test result.
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchBrowser } from '../../app/golden/browser.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(HERE, '../..')
const APP_ROOT = path.join(REPO_ROOT, 'app')
const SERVER_SCRIPT = path.join(APP_ROOT, 'golden/start-home-server.sh')
const SNJS_DIR = path.join(APP_ROOT, 'packages/snjs')
const SERVER_URL = 'http://localhost:3123'
const GLOBAL_TIMEOUT_MS = Number(process.env.SNJS_MOCHA_TIMEOUT_MS || 60 * 60 * 1000)

function parseArgs(argv) {
  const args = {}
  for (const arg of argv) {
    if (arg.startsWith('--suite=')) args.suite = arg.slice('--suite='.length)
    else if (arg.startsWith('--timeout=')) args.timeout = Number(arg.slice('--timeout='.length))
  }
  return args
}

function requireBuilds() {
  const required = [
    path.join(APP_ROOT, 'packages/snjs/dist/snjs.js'),
    path.join(APP_ROOT, 'packages/sncrypto-web/dist/sncrypto-web.js'),
  ]
  const missing = required.filter((file) => !fs.existsSync(file))
  if (missing.length > 0) {
    throw new Error(
      `Missing local builds:\n- ${missing.join('\n- ')}\nRun: cd app && yarn workspaces foreach -Rp --topological-dev --from @standardnotes/snjs run build`,
    )
  }
}

function startHomeServer() {
  const child = spawn('bash', [SERVER_SCRIPT], {
    cwd: APP_ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      HOME_SERVER_PORT: '3123',
      // Test-only values for the disposable server: keep token expiry,
      // revision-window and transfer-limit tests fast without changing production defaults.
      HOME_SERVER_EXTRA_ENV: [
        'ACCESS_TOKEN_AGE=4',
        'REFRESH_TOKEN_AGE=10',
        'EPHEMERAL_SESSION_AGE=300',
        'REVISIONS_FREQUENCY=1',
        'CONTENT_SIZE_TRANSFER_LIMIT=100000',
      ].join('\n'),
    },
  })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk) => (stdout += chunk.toString()))
  child.stderr.on('data', (chunk) => (stderr += chunk.toString()))

  const ready = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(`timed out waiting for home-server\nstdout:\n${stdout}\nstderr:\n${stderr}`))
    }, 30_000)
    const poll = setInterval(() => {
      const line = stdout
        .split('\n')
        .find((candidate) => candidate.startsWith('HOME_SERVER_READY '))
      if (line) {
        clearTimeout(timeout)
        clearInterval(poll)
        resolve(line.trim())
      }
    }, 100)
    child.once('exit', (code) => {
      clearTimeout(timeout)
      clearInterval(poll)
      reject(new Error(`home-server exited with code ${code}\nstdout:\n${stdout}\nstderr:\n${stderr}`))
    })
  })

  const stop = async () => {
    if (child.exitCode === null) {
      child.kill('SIGTERM')
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          child.kill('SIGKILL')
          resolve()
        }, 5_000)
        child.once('exit', () => {
          clearTimeout(timer)
          resolve()
        })
      })
    }
  }

  return { ready, stop }
}

async function waitForHealthcheck(url, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs
  let lastError
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url)
      if (response.ok) return
      lastError = new Error(`HTTP ${response.status}`)
    } catch (error) {
      lastError = error
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error(`home-server healthcheck failed at ${url}: ${lastError?.message || 'unknown error'}`)
}

function startStaticServer() {
  const require = createRequire(import.meta.url)
  const { createTestServer } = require(path.join(SNJS_DIR, 'e2e-server.js'))
  const server = http.createServer(createTestServer())
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      resolve({
        origin: `http://localhost:${address.port}`,
        close: () => new Promise((done) => server.close(done)),
      })
    })
  })
}

const args = parseArgs(process.argv.slice(2))
const timeoutMs = args.timeout || GLOBAL_TIMEOUT_MS
let server
let browser
let staticServer
let exitCode = 0

try {
  requireBuilds()

  server = startHomeServer()
  const readyLine = await server.ready
  await waitForHealthcheck(`${SERVER_URL}/healthcheck`)
  console.log(`home-server ready: ${readyLine}`)

  staticServer = await startStaticServer()
  browser = await launchBrowser()

  const context = await browser.newContext()
  const page = await context.newPage()
  const pageErrors = []
  const externalRequests = []
  const loadErrors = []
  const isLocalOrigin = (url) =>
    url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]' || url.hostname === '::1'

  let passCount = 0
  let failCount = 0
  let pendingCount = 0
  let finish
  let rejectFinish
  const finished = new Promise((resolve, reject) => {
    finish = resolve
    rejectFinish = reject
  })
  let settled = false
  const settle = (value, error) => {
    if (settled) return
    settled = true
    if (error) rejectFinish(error)
    else finish(value)
  }

  await page.exposeFunction('__reportSnjsMochaEvent', (event) => {
    if (!event || typeof event !== 'object') return
    if (event.type === 'pass') {
      passCount += 1
      console.log(`PASS ${event.title} (${event.duration ?? 0}ms)`)
    } else if (event.type === 'fail') {
      failCount += 1
      console.log(`FAIL ${event.title} (${event.duration ?? 0}ms): ${event.message || 'failed'}`)
      if (event.stack) console.log(event.stack)
    } else if (event.type === 'pending') {
      pendingCount += 1
      console.log(`PENDING ${event.title}`)
    } else if (event.type === 'loadError') {
      loadErrors.push(event.message || 'unknown test file load error')
      console.error(`LOAD ERROR ${event.message}`)
    } else if (event.type === 'end') {
      settle(event)
    }
  })

  page.on('pageerror', (error) => {
    pageErrors.push(error.message)
    console.error(`[browser pageerror] ${error.message}`)
  })
  page.on('crash', () => settle(undefined, new Error('browser page crashed')))
  page.on('console', (message) => {
    if (message.type() === 'error') console.error(`[browser console] ${message.text()}`)
  })

  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if ((url.protocol === 'http:' || url.protocol === 'https:') && !isLocalOrigin(url)) {
      externalRequests.push(url.href)
      console.error(`BLOCKED external request: ${url.href}`)
      route.abort().catch(() => {})
      return
    }
    route.continue().catch(() => {})
  })

  const suiteQuery = args.suite ? `&suite=${encodeURIComponent(args.suite)}` : ''
  const pageUrl = `${staticServer.origin}/mocha/test.html?bail=false${suiteQuery}`
  console.log(`opening ${pageUrl}`)
  await page.goto(pageUrl, { waitUntil: 'load' })

  const timeout = new Promise((_, reject) => {
    setTimeout(() => reject(new Error(`global timeout after ${timeoutMs}ms`)), timeoutMs)
  })
  const summary = await Promise.race([finished, timeout])

  const duration = summary.duration ?? 0
  console.log(
    `\nSummary: ${summary.passes ?? passCount} passed, ${summary.failures ?? failCount} failed, ${summary.pending ?? pendingCount} pending, ${duration}ms`,
  )

  if (externalRequests.length > 0) {
    console.warn(`Blocked non-local requests (${externalRequests.length}):\n- ${externalRequests.join('\n- ')}`)
  }
  if (pageErrors.length > 0) {
    console.warn(`Browser page errors observed during tests (${pageErrors.length}):\n- ${[...new Set(pageErrors)].join('\n- ')}`)
  }
  if (loadErrors.length > 0 || summary.loadError) {
    console.error(`Test file load errors (${loadErrors.length})`)
    exitCode = 1
  }
  if ((summary.failures ?? failCount) > 0) exitCode = 1
  if ((summary.passes ?? passCount) + (summary.failures ?? failCount) === 0) {
    console.error('No tests were executed')
    exitCode = 1
  }
} catch (error) {
  console.error(`SNJS MOCHA E2E FAILED: ${error?.stack || error}`)
  exitCode = 1
} finally {
  if (browser) await browser.close().catch(() => {})
  if (staticServer) await staticServer.close().catch(() => {})
  if (server) await server.stop().catch(() => {})
}

process.exit(exitCode)
