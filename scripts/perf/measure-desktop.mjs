#!/usr/bin/env node
/**
 * Startup and idle-memory measurement for a desktop shell that loads a URL.
 *
 * The shell must print `READY <ms>` on stdout once its page finishes loading
 * when SUBSTANDARD_NOTES_MEASURE is set. The minimal Electron wrapper in
 * clients/electron-min and the desktop client do this.
 *
 * Usage:
 *   node scripts/perf/measure-desktop.mjs --runs 5 --out /tmp/opencode/perf/electron.json \
 *     -- clients/electron-min/node_modules/.bin/electron clients/electron-min --server http://localhost:8080
 */
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const argv = process.argv.slice(2)
const separator = argv.indexOf('--')
if (separator === -1) {
  console.error('usage: measure-desktop.mjs [--runs 5] [--idle-ms 60000] [--out file] [--label name] -- <command> [args...]')
  process.exit(2)
}

const options = {}
for (let i = 0; i < separator; i++) {
  const arg = argv[i]
  if (!arg.startsWith('--')) continue
  const [key, inline] = arg.slice(2).split('=')
  options[key] = inline ?? argv[++i]
}

const command = argv[separator + 1]
const commandArgs = argv.slice(separator + 2)
if (!command) {
  console.error('missing command after --')
  process.exit(2)
}

const RUNS = Number(options.runs || 5)
const IDLE_MS = Number(options['idle-ms'] || 60000)
const OUT = path.resolve(String(options.out || path.join('scripts/perf', 'desktop.json')))
const LABEL = String(options.label || 'unlabeled')
const CLK_TCK = Number(execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8' }).trim()) || 100

function summarize(values) {
  const clean = values.filter((v) => Number.isFinite(v))
  if (!clean.length) return null
  const sorted = [...clean].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
  return { median, min: sorted[0], max: sorted[sorted.length - 1], count: clean.length }
}

function processTreeStats(rootPid) {
  const children = new Map()
  const cpuTicksByPid = new Map()
  for (const entry of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue
    try {
      const stat = fs.readFileSync(`/proc/${entry}/stat`, 'utf8')
      const close = stat.lastIndexOf(')')
      const fields = stat.slice(close + 2).split(' ')
      const ppid = Number(fields[1])
      const utime = Number(fields[11])
      const stime = Number(fields[12])
      if (!children.has(ppid)) children.set(ppid, [])
      children.get(ppid).push(Number(entry))
      if (Number.isFinite(utime) && Number.isFinite(stime)) cpuTicksByPid.set(Number(entry), utime + stime)
    } catch {
      // process disappeared
    }
  }
  let total = 0
  let cpuTicks = 0
  let processes = 0
  const stack = [rootPid]
  while (stack.length) {
    const pid = stack.pop()
    try {
      const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8')
      const match = status.match(/VmRSS:\s+(\d+)\s+kB/)
      if (match) {
        total += Number(match[1]) * 1024
        processes++
      }
      cpuTicks += cpuTicksByPid.get(pid) || 0
    } catch {
      continue
    }
    for (const child of children.get(pid) || []) stack.push(child)
  }
  return { rssBytes: total, cpuTicks, processes }
}

async function runOnce(index) {
  return new Promise((resolve) => {
    const child = spawn(command, commandArgs, {
      detached: true,
      env: { ...process.env, SUBSTANDARD_NOTES_MEASURE: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let ready = null
    let readyStats = null
    let idleStarted = null
    const started = Date.now()
    let settled = false

    const finish = async () => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      if (ready === null) {
        try {
          process.kill(-child.pid, 'SIGKILL')
        } catch {
          // already gone
        }
        return resolve({ run: index + 1, failed: true, stderr: stderr.slice(-4000) })
      }
      await new Promise((r) => setTimeout(r, IDLE_MS))
      const endStats = processTreeStats(child.pid)
      const idleSeconds = (Date.now() - idleStarted) / 1000
      const cpuDeltaTicks = readyStats ? Math.max(0, endStats.cpuTicks - readyStats.cpuTicks) : 0
      const idleCpuPercent =
        idleSeconds > 0 ? Math.round((cpuDeltaTicks / CLK_TCK / idleSeconds) * 10000) / 100 : null
      try {
        process.kill(-child.pid, 'SIGTERM')
      } catch {
        // already gone
      }
      await new Promise((r) => setTimeout(r, 2000))
      try {
        process.kill(-child.pid, 'SIGKILL')
      } catch {
        // already gone
      }
      resolve({
        run: index + 1,
        startupMs: ready,
        startupCpuMs: readyStats ? Math.round((readyStats.cpuTicks / CLK_TCK) * 1000) : null,
        idleCpuPercent,
        wallMs: Date.now() - started,
        rssBytes: endStats.rssBytes,
        rssProcesses: endStats.processes,
        stderr: stderr.slice(-2000),
      })
    }

    const timeout = setTimeout(finish, 120000)

    child.stdout.on('data', (chunk) => {
      stdout += chunk
      const match = stdout.match(/READY\s+(\d+)\s+ms/)
      if (match && ready === null) {
        ready = Number(match[1])
        readyStats = processTreeStats(child.pid)
        idleStarted = Date.now()
        setTimeout(finish, 0)
      }
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    child.on('error', (error) => {
      stderr += `\nspawn error: ${error.message}`
      finish()
    })
    child.on('exit', () => finish())
  })
}

const samples = []
for (let i = 0; i < RUNS; i++) {
  const sample = await runOnce(i)
  samples.push(sample)
  console.error(
    `run ${i + 1}/${RUNS}: ${sample.failed ? 'FAILED' : `${sample.startupMs} ms, cpu ${sample.startupCpuMs} ms, rss ${sample.rssBytes}, idle ${sample.idleCpuPercent}%`}`,
  )
}

const report = {
  schema: 1,
  label: LABEL,
  timestamp: new Date().toISOString(),
  command: [command, ...commandArgs].join(' '),
  environment: {
    os: `${os.platform()} ${os.release()} ${os.arch()}`,
    cpu: os.cpus()[0]?.model,
    cores: os.cpus().length,
    totalMemBytes: os.totalmem(),
    loadAverage: os.loadavg(),
    session: process.env.XDG_SESSION_TYPE || null,
    display: process.env.WAYLAND_DISPLAY || process.env.DISPLAY || null,
  },
  summary: {
    startupMs: summarize(samples.map((s) => s.startupMs)),
    startupCpuMs: summarize(samples.map((s) => s.startupCpuMs)),
    idleCpuPercent: summarize(samples.map((s) => s.idleCpuPercent)),
    rssBytes: summarize(samples.map((s) => s.rssBytes)),
  },
  samples,
}

await fsp.mkdir(path.dirname(OUT), { recursive: true })
await fsp.writeFile(OUT, `${JSON.stringify(report, null, 2)}\n`)
console.log(JSON.stringify({ out: OUT, summary: report.summary }, null, 2))
