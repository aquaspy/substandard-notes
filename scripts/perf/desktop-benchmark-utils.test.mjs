import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  evaluateRunPass,
  parseBenchmarkEventLine,
  processTreeStats,
  summarize,
} from './desktop-benchmark-utils.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))

const options = { expectedNotes: 300, switches: 2, typingChars: 2, idleMs: 0, offline: false, timeoutMs: 1000 }

function validEvents() {
  return [
    { type: 'installed', atMs: 1, readyState: 'loading' },
    { type: 'app-ready', atMs: 2 },
    { type: 'idle', atMs: 3, idleMs: 0 },
    { type: 'switch-complete', atMs: 4, latenciesMs: [1, 2] },
    {
      type: 'typing-complete',
      atMs: 5,
      medium: { latenciesMs: [1, 2], frameIntervalsMs: [1], framesOver16_7: 0, framesOver50: 0 },
      long: { latenciesMs: [2, 3], frameIntervalsMs: [2], framesOver16_7: 0, framesOver50: 0 },
    },
    { type: 'done', atMs: 6 },
  ]
}

function validMemory() {
  return {
    afterLoad: { rssBytes: 3_000, pssBytes: 2_000, processes: 2, rssProcesses: 2, pssProcesses: 2 },
    idle: { rssBytes: 2_000, pssBytes: 1_000, processes: 2, rssProcesses: 2, pssProcesses: 2 },
    afterWork: { rssBytes: 4_000, pssBytes: 3_000, processes: 2, rssProcesses: 2, pssProcesses: 2 },
  }
}

function fixtureReport() {
  return {
    validation: { pass: true, coldStartValid: true },
    readyMs: 100,
    appReadyWallMs: 200,
    appReadyInPageMs: 150,
    idleCpuPercent: 1.5,
    memory: validMemory(),
    events: validEvents(),
  }
}

test('summarize reports median, mean, p95, min and max', () => {
  assert.deepEqual(summarize([100, 1, 3, 2, 4]), {
    count: 5,
    min: 1,
    median: 3,
    mean: 22,
    p95: 100,
    max: 100,
  })
  assert.equal(summarize([]), null)
})

test('benchmark event parser accepts only JSON event objects', () => {
  assert.deepEqual(parseBenchmarkEventLine('prefix SN_BENCH_EVENT {"type":"done","atMs":1}'), {
    type: 'done',
    atMs: 1,
  })
  assert.equal(parseBenchmarkEventLine('SN_BENCH_EVENT not-json'), null)
  assert.equal(parseBenchmarkEventLine('SN_BENCH_EVENT []'), null)
  assert.equal(parseBenchmarkEventLine('ordinary output'), null)
})

test('run validation accepts a complete early-install run', () => {
  const result = evaluateRunPass({
    options,
    events: validEvents(),
    readyMs: 10,
    appReadyWallMs: 20,
    memory: validMemory(),
    idleCpuPercent: 0,
  })
  assert.equal(result.pass, true)
  assert.equal(result.coldStartValid, true)
  assert.deepEqual(result.reasons, [])
})

test('run validation rejects late installation and missing samples', () => {
  const events = validEvents()
  events[0].readyState = 'complete'
  events.find((event) => event.type === 'switch-complete').latenciesMs = [1]
  events.find((event) => event.type === 'typing-complete').medium.frameIntervalsMs = []
  const result = evaluateRunPass({
    options,
    events,
    readyMs: 10,
    appReadyWallMs: 20,
    memory: validMemory(),
    idleCpuPercent: 0,
  })
  assert.equal(result.pass, false)
  assert.equal(result.coldStartValid, false)
  assert.ok(result.reasons.includes('wrong switch sample count'))
  assert.ok(result.reasons.includes('wrong medium frame interval count'))
  assert.ok(result.reasons.some((reason) => reason.includes('early enough')))
})

test('run validation rejects incomplete memory trees and missing formal idle CPU', () => {
  const memory = validMemory()
  memory.idle.pssProcesses = 1
  const smoke = evaluateRunPass({
    options,
    events: validEvents(),
    readyMs: 10,
    appReadyWallMs: 20,
    memory,
    idleCpuPercent: null,
  })
  assert.equal(smoke.pass, false)
  assert.ok(smoke.reasons.some((reason) => reason.includes('idle whole-tree RSS/PSS')))

  const formal = evaluateRunPass({
    options: { ...options, idleMs: 60_000 },
    events: validEvents(),
    readyMs: 10,
    appReadyWallMs: 20,
    memory: validMemory(),
    idleCpuPercent: null,
  })
  assert.equal(formal.pass, false)
  assert.ok(formal.reasons.includes('missing idle CPU sample'))
})

test('processTreeStats reads real RSS and PSS for the current process', { skip: process.platform !== 'linux' }, () => {
  const stats = processTreeStats(process.pid)
  assert.ok(stats.rssBytes > 0)
  assert.ok(stats.pssBytes > 0)
  assert.ok(stats.processes >= 1)
  assert.ok(stats.perProcess.some((entry) => entry.pid === process.pid))
})

test('summarizer preserves runbook markers and writes comparative JSON', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sn-desktop-summary-test-'))
  try {
    const tauri = path.join(tmp, 'tauri.json')
    const electron = path.join(tmp, 'electron.json')
    const out = path.join(tmp, 'runbook.md')
    const json = path.join(tmp, 'summary.json')
    fs.writeFileSync(tauri, JSON.stringify(fixtureReport()))
    fs.writeFileSync(electron, JSON.stringify(fixtureReport()))
    fs.writeFileSync(
      out,
      `prefix\n<!-- RESULTS:BEGIN -->\nold\n<!-- RESULTS:END -->\nsuffix\n`,
    )
    execFileSync(
      process.execPath,
      [
        path.join(HERE, 'summarize-desktop-0.8.mjs'),
        '--out',
        out,
        '--json',
        json,
        '--tauri',
        tauri,
        '--electron',
        electron,
      ],
      { stdio: 'pipe' },
    )
    const runbook = fs.readFileSync(out, 'utf8')
    assert.ok(runbook.startsWith('prefix\n<!-- RESULTS:BEGIN -->'))
    assert.ok(runbook.includes('| READY ms |'))
    assert.ok(runbook.includes('All runs passed: yes'))
    assert.ok(runbook.endsWith('<!-- RESULTS:END -->\nsuffix\n'))
    const summary = JSON.parse(fs.readFileSync(json, 'utf8'))
    assert.equal(summary.allRunsPassed, true)
    assert.equal(summary.groups.tauri.totalRuns, 1)
    assert.equal(summary.groups.electron.validRuns, 1)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})
