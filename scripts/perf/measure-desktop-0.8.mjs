#!/usr/bin/env node
/**
 * Runs ONE opt-in Fase 4 desktop benchmark round. The profile must already be
 * signed in and synchronized. No account credentials are accepted by this script.
 *
 * Tauri example (command after --):
 *   node scripts/perf/measure-desktop-0.8.mjs --client tauri --out /tmp/tauri.json \
 *     -- clients/tauri/target/release/substandard-notes-desktop --server http://localhost:8080/api
 *
 * Electron uses --cdp-port and injects the exact same compiled benchmark-core.js.
 */
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  BENCH_EVENT_MARKER,
  evaluateRunPass,
  parseBenchmarkEventLine,
  processTreeStats,
} from './desktop-benchmark-utils.mjs'

function parseArgs(argv) {
  const separator = argv.indexOf('--')
  if (separator === -1) throw new Error('missing command after --')
  const args = {
    client: '',
    out: '',
    idleMs: 60_000,
    timeoutMs: 120_000,
    offline: false,
    cdpPort: 9223,
    expectedNotes: 300,
    switches: 30,
    typingChars: 200,
    core: path.resolve('clients/tauri/ui-dist/javascripts/renderer/benchmark-core.js'),
  }
  const options = argv.slice(0, separator)
  for (let index = 0; index < options.length; index++) {
    const arg = options[index]
    if (!arg.startsWith('--')) throw new Error(`unexpected argument ${arg}`)
    const key = arg.slice(2)
    if (key === 'offline') {
      args.offline = true
      continue
    }
    const value = options[++index]
    if (value === undefined) throw new Error(`missing value for --${key}`)
    switch (key) {
      case 'client':
      case 'out':
      case 'core':
        args[key] = value
        break
      case 'cdp-port':
        args.cdpPort = Number(value)
        break
      case 'idle-ms':
        args.idleMs = Number(value)
        break
      case 'timeout-ms':
        args.timeoutMs = Number(value)
        break
      case 'expected-notes':
        args.expectedNotes = Number(value)
        break
      case 'switches':
        args.switches = Number(value)
        break
      case 'typing-chars':
        args.typingChars = Number(value)
        break
      default:
        throw new Error(`unknown option --${key}`)
    }
  }
  if (!['tauri', 'electron'].includes(args.client)) throw new Error('--client must be tauri or electron')
  if (!args.out) throw new Error('--out is required')
  if (separator + 1 >= argv.length) throw new Error('missing command after --')
  args.command = argv[separator + 1]
  args.commandArgs = argv.slice(separator + 2)
  args.out = path.resolve(args.out)
  args.core = path.resolve(args.core)
  const numeric = [args.idleMs, args.timeoutMs, args.cdpPort, args.expectedNotes, args.switches, args.typingChars]
  if (!numeric.every(Number.isFinite)) throw new Error('numeric options must be finite numbers')
  if (args.expectedNotes < 1 || args.expectedNotes > 10_000) throw new Error('invalid --expected-notes')
  if (args.switches < 1 || args.switches > 1_000) throw new Error('invalid --switches')
  if (args.typingChars < 1 || args.typingChars > 10_000) throw new Error('invalid --typing-chars')
  if (args.idleMs < 0 || args.idleMs > 3_600_000) throw new Error('invalid --idle-ms')
  if (args.timeoutMs < 1_000 || args.timeoutMs > 3_600_000) throw new Error('invalid --timeout-ms')
  if (args.cdpPort < 1 || args.cdpPort > 65_535) throw new Error('invalid --cdp-port')
  return args
}

const args = parseArgs(process.argv.slice(2))
const options = {
  expectedNotes: args.expectedNotes,
  switches: args.switches,
  typingChars: args.typingChars,
  idleMs: args.idleMs,
  offline: args.offline,
  timeoutMs: args.timeoutMs,
}
const clkTck = Number(execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8' }).trim()) || 100
const startedWall = Date.now()
const env = { ...process.env, SUBSTANDARD_NOTES_MEASURE: '1' }
delete env.SUBSTANDARD_NOTES_BENCH
delete env.SUBSTANDARD_NOTES_BENCH_OPTIONS
if (args.client === 'tauri') {
  env.SUBSTANDARD_NOTES_BENCH = '1'
  env.SUBSTANDARD_NOTES_BENCH_OPTIONS = JSON.stringify(options)
}

const child = spawn(args.command, args.commandArgs, {
  detached: true,
  env,
  stdio: ['ignore', 'pipe', 'pipe'],
})

let stdout = ''
let stderr = ''
let readyMs = null
let appReadyReportedMs = null
let appReadyWallMs = null
let appReadyInPageMs = null
let idleCpuPercent = null
let failure = null
let completed = false
let resolveRun
const runDone = new Promise((resolve) => {
  resolveRun = resolve
})
const events = []
const memory = {}
let eventChain = Promise.resolve()
let cdpBrowser = null
let stdoutPending = ''
const electronPageDrains = new WeakMap()

function complete(error = null) {
  if (completed) return
  completed = true
  if (error) failure = error instanceof Error ? error.message : String(error)
  resolveRun()
}

function appendOutput(current, chunk, limit) {
  const combined = current + chunk.toString()
  return combined.length > limit ? combined.slice(-limit) : combined
}

function parseReadyLines() {
  const ready = stdout.match(/(?<![A-Z_])READY\s+(\d+)\s+ms/)
  if (ready && readyMs === null) readyMs = Number(ready[1])
  const appReady = stdout.match(/APP_READY\s+(\d+)\s+ms/)
  if (appReady) appReadyReportedMs = Number(appReady[1])
}

async function handleEvent(event) {
  events.push(event)
  if (event.type === 'app-ready' && !memory.afterLoad) {
    appReadyWallMs = Date.now() - startedWall
    appReadyInPageMs = event.atMs
    memory.afterLoad = processTreeStats(child.pid)
  } else if (event.type === 'idle' && !memory.idle) {
    memory.idle = processTreeStats(child.pid)
    const appReady = events.find((candidate) => candidate.type === 'app-ready')
    if (appReady && memory.afterLoad) {
      const idleSeconds = Math.max(0.001, (event.atMs - appReady.atMs) / 1000)
      const deltaTicks = Math.max(0, memory.idle.cpuTicks - memory.afterLoad.cpuTicks)
      idleCpuPercent = Math.round(((deltaTicks / clkTck / idleSeconds) * 100) * 1000) / 1000
    }
  } else if (event.type === 'done' && !memory.afterWork) {
    memory.afterWork = processTreeStats(child.pid)
    complete()
  } else if (event.type === 'error') {
    complete(new Error(event.message || 'benchmark reported an error'))
  }
}

function enqueueEvent(event) {
  eventChain = eventChain.then(() => handleEvent(event)).catch((error) => complete(error))
}

function enqueueLine(line) {
  const event = parseBenchmarkEventLine(line)
  if (event) enqueueEvent(event)
}

child.stdout.on('data', (chunk) => {
  stdout = appendOutput(stdout, chunk, 200_000)
  parseReadyLines()
  stdoutPending += chunk.toString()
  const lines = stdoutPending.split(/\r?\n/)
  stdoutPending = lines.pop() || ''
  for (const line of lines) enqueueLine(line)
})
child.stderr.on('data', (chunk) => {
  stderr = appendOutput(stderr, chunk, 40_000)
})
child.on('error', (error) => complete(error))
child.on('exit', (code, signal) => {
  if (stdoutPending) {
    enqueueLine(stdoutPending)
    stdoutPending = ''
  }
  if (!completed) complete(new Error(`application exited early (code=${code}, signal=${signal})`))
})

function drainElectronPage(page) {
  const previous = electronPageDrains.get(page) || Promise.resolve()
  const drain = previous.then(async () => {
    if (page.isClosed()) return
    let queued
    try {
      queued = await page.evaluate(() => {
        const queue = window.__SN_BENCH_EVENT_QUEUE__
        if (!Array.isArray(queue)) return []
        return queue.splice(0, queue.length)
      })
    } catch (error) {
      complete(error)
      return
    }
    for (const event of queued) {
      if (event && typeof event === 'object' && typeof event.type === 'string') {
        enqueueEvent(event)
      }
    }
  })
  electronPageDrains.set(page, drain)
  return drain
}

function electronInitSource(coreSource) {
  return `
window.__SN_BENCH_OPTIONS__ = ${JSON.stringify(options)};
window.__SN_BENCH_EVENT_QUEUE__ = [];
window.__SN_BENCH_REPORT__ = (event) => {
  window.__SN_BENCH_EVENT_QUEUE__.push(event);
  console.log('SN_BENCH_EVENT ' + JSON.stringify(event));
};
${coreSource}
window.__SN_DOM_BENCH__.start(window.__SN_BENCH_OPTIONS__);
`
}

async function setupElectron() {
  const { chromium } = await import('playwright-core')
  const endpoint = `http://127.0.0.1:${args.cdpPort}`
  const deadline = Date.now() + Math.min(args.timeoutMs, 30_000)
  while (Date.now() < deadline) {
    if (completed) return
    try {
      const response = await fetch(`${endpoint}/json/version`)
      if (response.ok) break
    } catch {
      // CDP is not ready yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 10))
  }

  cdpBrowser = await chromium.connectOverCDP(endpoint)
  const context = cdpBrowser.contexts()[0]
  if (!context) throw new Error('Electron CDP has no browser context')
  const attach = (page) => {
    page.on('console', (message) => {
      // The queue is the source of truth; console is only a wake-up signal. This
      // retains events emitted before CDP attached without polling the renderer.
      if (message.text().includes(BENCH_EVENT_MARKER)) void drainElectronPage(page)
    })
    page.on('pageerror', (error) => complete(error))
  }
  for (const page of context.pages()) attach(page)
  context.on('page', attach)
  const coreSource = fs.readFileSync(args.core, 'utf8')
  await context.addInitScript({ content: electronInitSource(coreSource) })
  // Drain anything emitted between page creation and CDP attachment. Later
  // console notifications drain the same queue in order, without duplicates.
  await Promise.all(context.pages().map((page) => drainElectronPage(page)))
}

const timeout = setTimeout(
  () => complete(new Error(`benchmark harness timed out after ${args.timeoutMs + args.idleMs + 120_000} ms`)),
  args.timeoutMs + args.idleMs + 120_000,
)

if (args.client === 'electron') {
  await setupElectron().catch(complete)
}
await runDone
clearTimeout(timeout)
await eventChain

if (cdpBrowser) await cdpBrowser.close().catch(() => {})
try {
  process.kill(-child.pid, 'SIGTERM')
} catch {
  // Already exited.
}
await new Promise((resolve) => setTimeout(resolve, 2_000))
if (child.exitCode === null && child.signalCode === null) {
  try {
    process.kill(-child.pid, 'SIGKILL')
  } catch {
    // Already exited.
  }
}

const validation = evaluateRunPass({
  options,
  events,
  readyMs,
  appReadyWallMs,
  memory,
  idleCpuPercent,
})
if (failure) validation.reasons.push(failure)
if (env.SUBSTANDARD_NOTES_ALLOW_UNSANDBOXED === '1') {
  validation.reasons.push('benchmark run used SUBSTANDARD_NOTES_ALLOW_UNSANDBOXED=1')
}
validation.pass = validation.reasons.length === 0
const report = {
  schema: 1,
  client: args.client,
  timestamp: new Date().toISOString(),
  command: [args.command, ...args.commandArgs],
  options,
  environment: {
    os: `${os.platform()} ${os.release()} ${os.arch()}`,
    cpu: os.cpus()[0]?.model,
    cores: os.cpus().length,
    totalMemBytes: os.totalmem(),
    loadAverage: os.loadavg(),
    session: process.env.XDG_SESSION_TYPE || null,
    display: process.env.WAYLAND_DISPLAY || process.env.DISPLAY || null,
    gdkBackend: process.env.GDK_BACKEND || null,
    electronOzonePlatformHint: process.env.ELECTRON_OZONE_PLATFORM_HINT || null,
    webkitDisableDmabufRenderer: process.env.WEBKIT_DISABLE_DMABUF_RENDERER || null,
    webkitForceSandbox: process.env.WEBKIT_FORCE_SANDBOX || null,
    allowUnsandboxed: process.env.SUBSTANDARD_NOTES_ALLOW_UNSANDBOXED === '1',
    webkitGtk: (() => {
      try {
        return execFileSync('pkg-config', ['--modversion', 'webkitgtk-6.0'], { encoding: 'utf8' }).trim()
      } catch {
        return null
      }
    })(),
  },
  readyMs,
  appReadyReportedMs,
  appReadyWallMs,
  appReadyInPageMs,
  idleCpuPercent,
  memory,
  events,
  validation,
  stdoutTail: stdout.slice(-10_000),
  stderrTail: stderr.slice(-10_000),
}
fs.mkdirSync(path.dirname(args.out), { recursive: true })
fs.writeFileSync(args.out, `${JSON.stringify(report, null, 2)}\n`)
console.log(
  JSON.stringify(
    {
      out: args.out,
      pass: validation.pass,
      coldStartValid: validation.coldStartValid,
      reasons: validation.reasons,
      readyMs,
      appReadyWallMs,
      idleCpuPercent,
      memory: Object.fromEntries(
        Object.entries(memory).map(([key, value]) => [
          key,
          { rssBytes: value.rssBytes, pssBytes: value.pssBytes, processes: value.processes },
        ]),
      ),
    },
    null,
    2,
  ),
)
if (!validation.pass) process.exitCode = 1
