#!/usr/bin/env node
/** Summarizes raw measure-desktop-0.8.mjs reports without hiding invalid runs. */
import fs from 'node:fs'
import path from 'node:path'
import { summarize } from './desktop-benchmark-utils.mjs'

const GROUP_FLAGS = {
  '--tauri': 'tauri',
  '--electron': 'electron',
  '--tauri-offline': 'tauriOffline',
  '--electron-offline': 'electronOffline',
}

function parseArgs(argv) {
  const args = { out: '', json: '', groups: { tauri: [], electron: [], tauriOffline: [], electronOffline: [] } }
  let group = null
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]
    if (arg === '--out' || arg === '--json') {
      args[arg.slice(2)] = argv[++index]
      group = null
    } else if (GROUP_FLAGS[arg]) {
      group = GROUP_FLAGS[arg]
    } else if (arg.startsWith('--')) {
      throw new Error(`unknown option ${arg}`)
    } else if (group) {
      args.groups[group].push(path.resolve(arg))
    } else {
      throw new Error(`input ${arg} has no group flag`)
    }
  }
  if (!args.out) throw new Error('--out is required')
  if (!args.groups.tauri.length || !args.groups.electron.length) {
    throw new Error('at least one --tauri and one --electron report are required')
  }
  args.out = path.resolve(args.out)
  args.json = path.resolve(args.json || path.join(path.dirname(args.out), 'results', 'tauri-vs-electron-0.8-summary.json'))
  return args
}

const args = parseArgs(process.argv.slice(2))

function readReports(paths) {
  return paths.map((file) => ({ file, report: JSON.parse(fs.readFileSync(file, 'utf8')) }))
}

function values(reports, selector, flatten = false) {
  const selected = reports
    .map((report) => selector(report))
    .filter((value) => value !== null && value !== undefined)
  return flatten ? selected.flat() : selected
}

function eventValues(reports, type, selector, flatten = false) {
  return values(
    reports,
    (report) => {
      const event = report.events.find((candidate) => candidate.type === type)
      return event ? selector(event) : null
    },
    flatten,
  )
}

function memorySummary(reports, moment) {
  return {
    rssBytes: summarize(values(reports, (report) => report.memory?.[moment]?.rssBytes)),
    pssBytes: summarize(values(reports, (report) => report.memory?.[moment]?.pssBytes)),
  }
}

function groupSummary(entries) {
  const valid = entries.filter(({ report }) => report.validation?.pass && report.validation?.coldStartValid)
  const reports = valid.map(({ report }) => report)
  const typingMediumFrames = eventValues(reports, 'typing-complete', (event) => event.medium?.frameIntervalsMs, true)
  const typingLongFrames = eventValues(reports, 'typing-complete', (event) => event.long?.frameIntervalsMs, true)
  return {
    inputs: entries.map(({ file }) => file),
    totalRuns: entries.length,
    validRuns: valid.length,
    allRunsPassed: valid.length === entries.length,
    cold: {
      readyMs: summarize(values(reports, (report) => report.readyMs)),
      appReadyWallMs: summarize(values(reports, (report) => report.appReadyWallMs)),
      appReadyInPageMs: summarize(values(reports, (report) => report.appReadyInPageMs)),
    },
    switchesMs: summarize(eventValues(reports, 'switch-complete', (event) => event.latenciesMs, true)),
    typingMediumMs: summarize(eventValues(reports, 'typing-complete', (event) => event.medium?.latenciesMs, true)),
    typingLongMs: summarize(eventValues(reports, 'typing-complete', (event) => event.long?.latenciesMs, true)),
    typingFrames: {
      medium: summarize(typingMediumFrames),
      long: summarize(typingLongFrames),
      mediumOver16_7: values(reports, (report) => report.events.find((event) => event.type === 'typing-complete')?.medium?.framesOver16_7).reduce((a, b) => a + b, 0),
      mediumOver50: values(reports, (report) => report.events.find((event) => event.type === 'typing-complete')?.medium?.framesOver50).reduce((a, b) => a + b, 0),
      longOver16_7: values(reports, (report) => report.events.find((event) => event.type === 'typing-complete')?.long?.framesOver16_7).reduce((a, b) => a + b, 0),
      longOver50: values(reports, (report) => report.events.find((event) => event.type === 'typing-complete')?.long?.framesOver50).reduce((a, b) => a + b, 0),
    },
    memory: {
      afterLoad: memorySummary(reports, 'afterLoad'),
      idle: memorySummary(reports, 'idle'),
      afterWork: memorySummary(reports, 'afterWork'),
    },
    idleCpuPercent: summarize(values(reports, (report) => report.idleCpuPercent)),
  }
}

const groups = Object.fromEntries(
  Object.entries(args.groups).map(([name, files]) => [name, groupSummary(readReports(files))]),
)
const summary = {
  schema: 1,
  timestamp: new Date().toISOString(),
  groups,
  allRunsPassed: Object.values(groups).every((group) => group.allRunsPassed),
}

function number(value) {
  return Number.isFinite(value) ? value.toFixed(2) : 'n/a'
}

function medianP95(summary, transformer = number) {
  if (!summary) return 'n/a'
  return `${transformer(summary.median)} / ${transformer(summary.p95)}`
}

function mib(value) {
  return Number.isFinite(value) ? (value / 1024 / 1024).toFixed(1) : 'n/a'
}

function comparisonRows(tauri, electron) {
  if (!tauri || !electron) return []
  return [
    ['READY ms', medianP95(tauri.cold.readyMs), medianP95(electron.cold.readyMs)],
    ['APP_READY wall ms', medianP95(tauri.cold.appReadyWallMs), medianP95(electron.cold.appReadyWallMs)],
    ['APP_READY in-page ms', medianP95(tauri.cold.appReadyInPageMs), medianP95(electron.cold.appReadyInPageMs)],
    ['30 note switches ms', medianP95(tauri.switchesMs), medianP95(electron.switchesMs)],
    ['200 medium inputs ms', medianP95(tauri.typingMediumMs), medianP95(electron.typingMediumMs)],
    ['200 long-note inputs ms', medianP95(tauri.typingLongMs), medianP95(electron.typingLongMs)],
    ['PSS after load MiB', medianP95(tauri.memory.afterLoad.pssBytes, mib), medianP95(electron.memory.afterLoad.pssBytes, mib)],
    ['PSS idle MiB', medianP95(tauri.memory.idle.pssBytes, mib), medianP95(electron.memory.idle.pssBytes, mib)],
    ['PSS after work MiB', medianP95(tauri.memory.afterWork.pssBytes, mib), medianP95(electron.memory.afterWork.pssBytes, mib)],
    ['RSS after load MiB', medianP95(tauri.memory.afterLoad.rssBytes, mib), medianP95(electron.memory.afterLoad.rssBytes, mib)],
    ['RSS idle MiB', medianP95(tauri.memory.idle.rssBytes, mib), medianP95(electron.memory.idle.rssBytes, mib)],
    ['RSS after work MiB', medianP95(tauri.memory.afterWork.rssBytes, mib), medianP95(electron.memory.afterWork.rssBytes, mib)],
    ['idle CPU %', medianP95(tauri.idleCpuPercent), medianP95(electron.idleCpuPercent)],
  ]
}

function markdownTable(tauri, electron) {
  const rows = comparisonRows(tauri, electron)
  return [
    '| Metric (median / p95) | Tauri | Electron |',
    '| --- | ---: | ---: |',
    ...rows.map(([metric, tauriValue, electronValue]) => `| ${metric} | ${tauriValue} | ${electronValue} |`),
  ].join('\n')
}

const sections = [
    `Generated: ${summary.timestamp}`,
    '',
    `**All runs passed: ${summary.allRunsPassed ? 'yes' : 'NO — repeat invalid runs before Go/No-Go'}**`,
    '',
    'Values are median / p95. Memory is the sum over each complete process tree; PSS uses smaps_rollup and RSS uses VmRSS.',
    '',
    '## Online',
    '',
    markdownTable(groups.tauri, groups.electron),
  ]
if (groups.tauriOffline.totalRuns || groups.electronOffline.totalRuns) {
  sections.push('', '## Offline', '', markdownTable(groups.tauriOffline, groups.electronOffline))
}
sections.push(
  '',
  '## Run counts and frame counts',
  '',
  ...Object.entries(groups).map(
    ([name, group]) =>
      `- ${name}: ${group.validRuns}/${group.totalRuns} valid; frames >16.7 ms medium=${group.typingFrames.mediumOver16_7}, long=${group.typingFrames.longOver16_7}; >50 ms medium=${group.typingFrames.mediumOver50}, long=${group.typingFrames.longOver50}.`,
  ),
  '',
  'Raw inputs and unrounded summaries are in the sibling JSON report. Manual tactile typing, functional/security gates, package sizes and the Go/No-Go rationale must be recorded below.',
)
const rendered = sections.join('\n')

fs.mkdirSync(path.dirname(args.json), { recursive: true })
fs.writeFileSync(args.json, `${JSON.stringify(summary, null, 2)}\n`)

const begin = '<!-- RESULTS:BEGIN -->'
const end = '<!-- RESULTS:END -->'
const existing = fs.existsSync(args.out) ? fs.readFileSync(args.out, 'utf8') : ''
const beginIndex = existing.indexOf(begin)
const endIndex = existing.indexOf(end)
if (beginIndex === -1 || endIndex === -1 || endIndex < beginIndex) {
  throw new Error(`${args.out} must contain ${begin} and ${end} markers`)
}
const updated = `${existing.slice(0, beginIndex + begin.length)}\n${rendered}\n${existing.slice(endIndex)}`
fs.writeFileSync(args.out, updated)
console.log(JSON.stringify({ out: args.out, json: args.json, allRunsPassed: summary.allRunsPassed }, null, 2))
if (!summary.allRunsPassed) process.exitCode = 1
