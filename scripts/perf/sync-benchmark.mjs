#!/usr/bin/env node
/**
 * Reproducible concurrent sync benchmark for the Substandard Notes home-server.
 *
 * Starts a disposable home-server against a fresh SQLite database, registers a
 * synthetic account over HTTP, then drives multiple concurrent clients against
 * POST /v1/items. It measures throughput and p50/p95/p99 request latency, and
 * verifies that every uploaded item is present with the exact same ciphertext
 * in SQLite (zero data loss) with WAL mode and an intact database.
 */
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(HERE, '../..')

function parseArgs(argv) {
  const args = {
    serverRoot: path.join(REPO_ROOT, 'server'),
    port: 3211,
    clients: 8,
    requestsPerClient: 25,
    readsPerClient: 10,
    label: 'baseline',
    out: '',
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (!arg.startsWith('--')) continue
    const key = arg.slice(2)
    const value = argv[++i]
    if (key === 'server-root') args.serverRoot = path.resolve(value)
    else if (key === 'port') args.port = Number(value)
    else if (key === 'clients') args.clients = Number(value)
    else if (key === 'requests-per-client') args.requestsPerClient = Number(value)
    else if (key === 'reads-per-client') args.readsPerClient = Number(value)
    else if (key === 'label') args.label = value
    else if (key === 'out') args.out = path.resolve(value)
  }
  return args
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)
  return sorted[Math.max(0, index)]
}

function summarize(latencies) {
  const sorted = [...latencies].sort((a, b) => a - b)
  const sum = sorted.reduce((total, value) => total + value, 0)
  return {
    count: sorted.length,
    min: sorted[0] ?? 0,
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99),
    max: sorted[sorted.length - 1] ?? 0,
    mean: sorted.length > 0 ? sum / sorted.length : 0,
  }
}

function startHomeServer({ serverRoot, port }) {
  const pnpPath = path.join(serverRoot, '.pnp.cjs')
  const serverEntry = path.join(serverRoot, 'packages/home-server/dist/bin/server.js')
  if (!fs.existsSync(serverEntry)) throw new Error(`home-server is not built: ${serverEntry}`)
  if (!fs.existsSync(pnpPath)) throw new Error(`Yarn PnP file is missing: ${pnpPath}`)

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sn-sync-bench-'))
  const dbPath = path.join(tmpDir, 'home_server.sqlite')
  const logPath = path.join(tmpDir, 'server.log')
  fs.writeFileSync(
    path.join(tmpDir, '.env'),
    [
      `PORT=${port}`,
      'E2E_TESTING=true',
      `DB_SQLITE_DATABASE_PATH=${dbPath}`,
      `FILE_UPLOAD_PATH=${path.join(tmpDir, 'uploads')}`,
      'JWT_SECRET=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      'AUTH_JWT_SECRET=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      'ENCRYPTION_SERVER_KEY=cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
      'PSEUDO_KEY_PARAMS_KEY=dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
      'VALET_TOKEN_SECRET=eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
      'COOKIE_DOMAIN=localhost',
      'COOKIE_SECURE=false',
      'COOKIE_SAME_SITE=Lax',
      'LOG_LEVEL=error',
      '',
    ].join('\n'),
  )
  const logFd = fs.openSync(logPath, 'w')
  const child = spawn(process.execPath, ['--require', pnpPath, serverEntry], {
    cwd: tmpDir,
    env: { ...process.env, NODE_ENV: 'production' },
    stdio: ['ignore', logFd, logFd],
  })

  const ready = (async () => {
    const deadline = Date.now() + 30_000
    while (Date.now() < deadline) {
      if (child.exitCode !== null) {
        throw new Error(`home-server exited with code ${child.exitCode}:\n${fs.readFileSync(logPath, 'utf8')}`)
      }
      try {
        const response = await fetch(`http://localhost:${port}/healthcheck`)
        if (response.ok) return
      } catch {
        /* not ready */
      }
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    throw new Error(`home-server did not become healthy:\n${fs.readFileSync(logPath, 'utf8')}`)
  })()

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
    fs.closeSync(logFd)
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }

  return { ready, stop, tmpDir, dbPath, logPath }
}

function makeCiphertext(seed, length) {
  const body = crypto
    .createHash('sha256')
    .update(seed)
    .digest('base64')
    .replace(/=+$/g, '')
    .repeat(Math.ceil(length / 43))
    .slice(0, length)
  return `004:${body}:${body}:${body}:${body}`
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const server = startHomeServer(args)
  const baseUrl = `http://localhost:${args.port}`
  const headers = {
    'content-type': 'application/json',
    'x-snjs-version': '2.212.12',
    'x-application-version': 'Web-1.2.3',
  }

  try {
    await server.ready

    const email = `sync-bench-${Date.now()}@example.invalid`
    const password = 'sync-bench-password-004'
    const registrationResponse = await fetch(`${baseUrl}/v1/users`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ email, password, api: '20200115', version: '004', ephemeral: false }),
    })
    if (!registrationResponse.ok) {
      throw new Error(`registration failed: ${registrationResponse.status} ${await registrationResponse.text()}`)
    }
    const registration = await registrationResponse.json()
    const accessToken = registration.data.session.access_token
    const userUuid = registration.data.user.uuid
    const authHeaders = { ...headers, authorization: `Bearer ${accessToken}` }

    const totalWrites = args.clients * args.requestsPerClient
    const expectedItems = new Map()
    const writeLatencies = []
    const readLatencies = []
    let failures = 0
    let savedResponses = 0

    const writeStart = performance.now()
    await Promise.all(
      Array.from({ length: args.clients }, async (_, clientIndex) => {
        for (let requestIndex = 0; requestIndex < args.requestsPerClient; requestIndex++) {
          const itemUuid = crypto.randomUUID()
          const content = makeCiphertext(`${clientIndex}:${requestIndex}:${itemUuid}`, 768)
          const item = {
            uuid: itemUuid,
            content_type: 'Note',
            content,
            enc_item_key: makeCiphertext(`key:${itemUuid}`, 96),
            items_key_id: '11111111-1111-4111-8111-111111111111',
            deleted: false,
          }
          expectedItems.set(itemUuid, content)

          const started = performance.now()
          const response = await fetch(`${baseUrl}/v1/items`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({ api: '20200115', items: [item] }),
          })
          const elapsed = performance.now() - started
          writeLatencies.push(elapsed)

          if (!response.ok) {
            failures++
            continue
          }
          const body = await response.json()
          const saved = body.data?.saved_items ?? []
          if (saved.length === 1 && saved[0].uuid === itemUuid) {
            savedResponses++
          } else {
            failures++
          }
        }
      }),
    )
    const writeElapsedSeconds = (performance.now() - writeStart) / 1000

    const readStart = performance.now()
    await Promise.all(
      Array.from({ length: args.clients }, async () => {
        for (let requestIndex = 0; requestIndex < args.readsPerClient; requestIndex++) {
          const started = performance.now()
          const response = await fetch(`${baseUrl}/v1/items`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({ api: '20200115', items: [], limit: 100 }),
          })
          await response.arrayBuffer()
          readLatencies.push(performance.now() - started)
          if (!response.ok) failures++
        }
      }),
    )
    const readElapsedSeconds = (performance.now() - readStart) / 1000

    const db = new DatabaseSync(server.dbPath, { readOnly: true })
    const countRow = db.prepare('SELECT COUNT(*) AS count FROM items WHERE user_uuid = ? AND deleted = 0').get(userUuid)
    const storedRows = db.prepare('SELECT uuid, content FROM items WHERE user_uuid = ? AND deleted = 0').all(userUuid)
    const storedMap = new Map(storedRows.map((row) => [row.uuid, row.content]))
    let missing = 0
    let mismatched = 0
    for (const [uuid, content] of expectedItems) {
      if (!storedMap.has(uuid)) missing++
      else if (storedMap.get(uuid) !== content) mismatched++
    }
    const integrity = db.prepare('PRAGMA integrity_check').get()
    const journalMode = db.prepare('PRAGMA journal_mode').get()
    db.close()

    const result = {
      schema: 1,
      label: args.label,
      timestamp: new Date().toISOString(),
      config: {
        serverRoot: args.serverRoot,
        clients: args.clients,
        requestsPerClient: args.requestsPerClient,
        readsPerClient: args.readsPerClient,
        totalWrites,
        totalReads: args.clients * args.readsPerClient,
        payloadBytes: 768,
      },
      writes: {
        elapsedSeconds: writeElapsedSeconds,
        throughputRequestsPerSecond: writeLatencies.length / writeElapsedSeconds,
        throughputItemsPerSecond: totalWrites / writeElapsedSeconds,
        latencyMs: summarize(writeLatencies),
        savedResponses,
        failures,
      },
      reads: {
        elapsedSeconds: readElapsedSeconds,
        throughputRequestsPerSecond: readLatencies.length / readElapsedSeconds,
        latencyMs: summarize(readLatencies),
      },
      durability: {
        expectedItems: expectedItems.size,
        storedItems: Number(countRow.count),
        missingItems: missing,
        mismatchedItems: mismatched,
        integrityCheck: integrity?.integrity_check,
        journalMode: journalMode?.journal_mode,
      },
      pass:
        failures === 0 &&
        missing === 0 &&
        mismatched === 0 &&
        Number(countRow.count) === expectedItems.size &&
        integrity?.integrity_check === 'ok' &&
        journalMode?.journal_mode === 'wal',
    }

    console.log(JSON.stringify(result, null, 2))
    if (args.out) {
      fs.mkdirSync(path.dirname(args.out), { recursive: true })
      fs.writeFileSync(args.out, JSON.stringify(result, null, 2) + '\n')
    }
    if (!result.pass) process.exitCode = 1
  } finally {
    await server.stop()
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
