import fs from 'node:fs'

export const BENCH_EVENT_MARKER = 'SN_BENCH_EVENT '

export function percentile(sortedValues, percentile) {
  if (sortedValues.length === 0) return null
  const index = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.ceil((percentile / 100) * sortedValues.length) - 1),
  )
  return sortedValues[index]
}

export function summarize(values) {
  const clean = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b)
  if (clean.length === 0) return null
  const middle = Math.floor(clean.length / 2)
  const median = clean.length % 2 ? clean[middle] : (clean[middle - 1] + clean[middle]) / 2
  const mean = clean.reduce((total, value) => total + value, 0) / clean.length
  return {
    count: clean.length,
    min: clean[0],
    median,
    mean,
    p95: percentile(clean, 95),
    max: clean[clean.length - 1],
  }
}

export function parseBenchmarkEventLine(line) {
  const markerIndex = line.indexOf(BENCH_EVENT_MARKER)
  if (markerIndex === -1) return null
  const payload = line.slice(markerIndex + BENCH_EVENT_MARKER.length).trim()
  if (!payload) return null
  try {
    const event = JSON.parse(payload)
    if (!event || typeof event !== 'object' || typeof event.type !== 'string') return null
    return event
  } catch {
    return null
  }
}

function readNumber(pattern, text) {
  const match = text.match(pattern)
  return match ? Number(match[1]) : null
}

/** Returns whole-tree RSS, proportional-set size and CPU ticks from procfs. */
export function processTreeStats(rootPid, procRoot = '/proc') {
  const children = new Map()
  const cpuTicksByPid = new Map()
  for (const entry of fs.readdirSync(procRoot)) {
    if (!/^\d+$/.test(entry)) continue
    try {
      const stat = fs.readFileSync(`${procRoot}/${entry}/stat`, 'utf8')
      const close = stat.lastIndexOf(')')
      const fields = stat.slice(close + 2).split(' ')
      const ppid = Number(fields[1])
      const utime = Number(fields[11])
      const stime = Number(fields[12])
      if (!children.has(ppid)) children.set(ppid, [])
      children.get(ppid).push(Number(entry))
      if (Number.isFinite(utime) && Number.isFinite(stime)) {
        cpuTicksByPid.set(Number(entry), utime + stime)
      }
    } catch {
      // The process exited while the tree was being sampled.
    }
  }

  const perProcess = []
  let rssBytes = 0
  let pssBytes = 0
  let rssProcesses = 0
  let pssProcesses = 0
  let cpuTicks = 0
  const stack = [rootPid]
  while (stack.length) {
    const pid = stack.pop()
    try {
      const status = fs.readFileSync(`${procRoot}/${pid}/status`, 'utf8')
      const rssKb = readNumber(/VmRSS:\s+(\d+)\s+kB/, status)
      let pssKb = null
      try {
        const rollup = fs.readFileSync(`${procRoot}/${pid}/smaps_rollup`, 'utf8')
        pssKb = readNumber(/^Pss:\s+(\d+)\s+kB/m, rollup)
      } catch {
        // Kernel threads and short-lived processes may not have a readable rollup.
      }
      let comm = ''
      try {
        comm = fs.readFileSync(`${procRoot}/${pid}/comm`, 'utf8').trim()
      } catch {
        // Keep the numeric pid even if comm disappeared.
      }
      if (rssKb !== null) {
        rssBytes += rssKb * 1024
        rssProcesses++
      }
      if (pssKb !== null) {
        pssBytes += pssKb * 1024
        pssProcesses++
      }
      cpuTicks += cpuTicksByPid.get(pid) || 0
      perProcess.push({
        pid,
        comm,
        rssBytes: rssKb === null ? null : rssKb * 1024,
        pssBytes: pssKb === null ? null : pssKb * 1024,
      })
    } catch {
      // The process exited during the sample.
    }
    for (const child of children.get(pid) || []) stack.push(child)
  }

  perProcess.sort((a, b) => a.pid - b.pid)
  return {
    rootPid,
    rssBytes,
    pssBytes: pssProcesses > 0 ? pssBytes : null,
    rssProcesses,
    pssProcesses,
    cpuTicks,
    processes: perProcess.length,
    perProcess,
  }
}

export function evaluateRunPass({
  options,
  events,
  readyMs,
  appReadyWallMs,
  memory = {},
  idleCpuPercent = null,
}) {
  const reasons = []
  const byType = new Map(events.map((event) => [event.type, event]))
  const installed = byType.get('installed')
  const appReady = byType.get('app-ready')
  const switches = byType.get('switch-complete')
  const typing = byType.get('typing-complete')

  for (const type of ['installed', 'app-ready', 'idle', 'switch-complete', 'typing-complete', 'done']) {
    if (!byType.has(type)) reasons.push(`missing ${type}`)
  }
  if (byType.has('error')) reasons.push(byType.get('error').message || 'benchmark error')
  if (!Number.isFinite(readyMs) || readyMs <= 0) reasons.push('missing READY')
  if (!Number.isFinite(appReadyWallMs) || appReadyWallMs <= 0) reasons.push('missing APP_READY wall time')
  if (!Array.isArray(switches?.latenciesMs) || switches.latenciesMs.length !== options.switches) {
    reasons.push('wrong switch sample count')
  }
  for (const size of ['medium', 'long']) {
    const result = typing?.[size]
    if (!Array.isArray(result?.latenciesMs) || result.latenciesMs.length !== options.typingChars) {
      reasons.push(`wrong ${size} typing sample count`)
    }
    const expectedIntervals = Math.max(0, options.typingChars - 1)
    if (!Array.isArray(result?.frameIntervalsMs) || result.frameIntervalsMs.length !== expectedIntervals) {
      reasons.push(`wrong ${size} frame interval count`)
    }
    for (const field of ['framesOver16_7', 'framesOver50']) {
      if (!Number.isFinite(result?.[field]) || result[field] < 0) {
        reasons.push(`missing ${size} ${field}`)
      }
    }
  }
  for (const moment of ['afterLoad', 'idle', 'afterWork']) {
    const sample = memory?.[moment]
    // Zombies can report neither RSS nor PSS; every process reporting RSS must
    // also report PSS, otherwise the proportional total is incomplete.
    const completeTree =
      sample &&
      Number.isInteger(sample.processes) &&
      sample.processes > 0 &&
      Number.isInteger(sample.rssProcesses) &&
      sample.rssProcesses > 0 &&
      sample.pssProcesses === sample.rssProcesses
    if (
      !completeTree ||
      !Number.isFinite(sample.rssBytes) ||
      sample.rssBytes <= 0 ||
      !Number.isFinite(sample.pssBytes) ||
      sample.pssBytes <= 0
    ) {
      reasons.push(`missing or incomplete ${moment} whole-tree RSS/PSS sample`)
    }
  }
  if (options.idleMs > 0 && (!Number.isFinite(idleCpuPercent) || idleCpuPercent < 0)) {
    reasons.push('missing idle CPU sample')
  }

  const coldStartValid = Boolean(
    installed &&
      appReady &&
      installed.readyState === 'loading' &&
      Number.isFinite(installed.atMs) &&
      Number.isFinite(appReady.atMs) &&
      installed.atMs <= appReady.atMs &&
      Number.isFinite(readyMs) &&
      readyMs > 0 &&
      Number.isFinite(appReadyWallMs) &&
      appReadyWallMs > 0,
  )
  if (!coldStartValid) reasons.push('benchmark core was not installed early enough for a valid cold start')

  return { pass: reasons.length === 0, coldStartValid, reasons }
}
