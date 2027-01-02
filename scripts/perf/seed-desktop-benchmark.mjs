#!/usr/bin/env node
/**
 * Creates the Fase 4 account through the real web app/SNJS encryption path.
 * The Docker web stack must already be running at --base (default :8080).
 * Credentials are written only to a 0600 file outside the repository by default.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

function parseArgs(argv) {
  const args = {
    base: process.env.PERF_BASE_URL || 'http://localhost:8080',
    out: '/tmp/substandard-notes-0.8-bench/account.json',
    email: '',
    password: process.env.BENCH_PASSWORD || '',
    chrome: process.env.CHROME_PATH || '/usr/bin/chromium',
    force: false,
  }
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]
    if (!arg.startsWith('--')) continue
    const key = arg.slice(2)
    if (key === 'force') {
      args.force = true
      continue
    }
    const value = argv[++index]
    if (value === undefined) throw new Error(`missing value for --${key}`)
    if (!['base', 'out', 'email', 'password', 'chrome'].includes(key)) {
      throw new Error(`unknown option --${key}`)
    }
    args[key] = value
  }
  return args
}

const args = parseArgs(process.argv.slice(2))
const base = args.base.replace(/\/$/, '')
const baseUrl = new URL(base)
if (!['http:', 'https:'].includes(baseUrl.protocol)) {
  throw new Error(`unsupported base URL: ${base}`)
}
const out = path.resolve(args.out)
if (fs.existsSync(out) && !args.force) {
  throw new Error(`refusing to overwrite ${out}; choose another --out or pass --force`)
}
const email = args.email || `desktop-0.8+${Date.now()}@example.invalid`
const password = args.password || `${crypto.randomBytes(18).toString('base64url')}Aa1!`
const reused = Boolean(args.email)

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

async function registerAccount(page) {
  await page.goto(base, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(700)
  await dismissSpotlight(page)
  await openAccountMenu(page)
  if (!(await page.locator('button:visible', { hasText: 'Create free account' }).count())) {
    await openAccountMenu(page)
  }
  await page.locator('button:visible', { hasText: 'Create free account' }).first().click()
  await page.locator('input[type="email"]:visible').fill(email)
  await page.locator('input[type="password"]:visible').fill(password)
  await page.locator('button:visible', { hasText: /^Next$/ }).first().click()
  await page.waitForTimeout(300)
  await page.locator('input[placeholder="Confirm password"]:visible').fill(password)
  await page.locator('button:visible', { hasText: 'Create account & sign in' }).first().click()
}

async function signIn(page) {
  await page.goto(base, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(700)
  await dismissSpotlight(page)
  await openAccountMenu(page)
  await page.locator('button:visible', { hasText: /^Sign in$/ }).last().click()
  await page.locator('input[type="email"]:visible').fill(email)
  await page.locator('input[type="password"]:visible').fill(password)
  await page.locator('button:visible', { hasText: /^Sign in$/ }).last().click()
}

async function waitForApplication(page) {
  await page.waitForFunction(
    () => Boolean(window.mainApplicationGroup?.primaryApplication?.itemListController),
    null,
    { timeout: 120_000 },
  )
  await page.waitForTimeout(4_500)
}

async function seed(page) {
  return page.evaluate(
    async ({ noteCount, tagCount, longNoteCount, reused }) => {
      const app = window.mainApplicationGroup?.primaryApplication
      if (!app) throw new Error('application is unavailable')
      const plainEditor = 'com.standardnotes.plain-text'
      const existing = [...app.itemListController.notes]
      if (reused && existing.length > 0) {
        throw new Error('refusing to seed a reused account that already contains notes')
      }
      // A new account can contain one automatically created placeholder. Delete it
      // without an intermediate empty sync, then create the real dataset immediately.
      for (const note of existing) {
        await app.mutator.deleteItem(note)
      }

      const tags = []
      for (let index = 0; index < tagCount; index++) {
        tags.push(await app.mutator.createTag({ title: `Bench Tag ${String(index + 1).padStart(2, '0')}` }))
      }

      const notes = []
      const createNote = async (index, text) => {
        const title = `Bench ${String(index + 1).padStart(4, '0')}`
        const note = await app.notesController.createNoteWithContent(plainEditor, title, text)
        notes.push(note)
        await app.mutator.addTagToNote(note, tags[index % tagCount], false)
        if ((index + 1) % 25 === 0 || index + 1 === noteCount) {
          console.log(`[seed] ${index + 1}/${noteCount}`)
          await app.sync.sync()
          await app.sync.awaitCurrentSyncs()
        }
      }

      // Older 290 notes: short and medium bodies. The final ten are newest and
      // alternate short/long so both types are on the first rendered page.
      for (let index = 0; index < noteCount - 10; index++) {
        const medium = index % 3 === 0
        const body = medium ? 'm'.repeat(6_000) : 's'.repeat(200 + (index % 500))
        await createNote(index, `Benchmark note ${index + 1}\n${body}`)
      }
      for (let offset = 0; offset < 10; offset++) {
        const index = noteCount - 10 + offset
        const long = offset % 2 === 0
        const body = long ? 'L'.repeat(50 * 1024) : 's'.repeat(500)
        await createNote(index, `Benchmark ${long ? 'long' : 'short'} ${index + 1}\n${body}`)
      }

      await app.sync.sync()
      await app.sync.awaitCurrentSyncs()
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const longNotes = notes.filter((note) => (note.text || '').length >= 45_000).length
      const result = {
        createdNotes: notes.length,
        activeNotes: app.itemListController.notes.length,
        createdTags: tags.length,
        longNotes,
        expectedLongNotes: longNoteCount,
      }
      if (
        result.createdNotes !== noteCount ||
        result.activeNotes !== noteCount ||
        result.createdTags !== tagCount ||
        result.longNotes !== longNoteCount
      ) {
        throw new Error(`seed verification failed: ${JSON.stringify(result)}`)
      }
      return result
    },
    { noteCount: 300, tagCount: 20, longNoteCount: 5, reused },
  )
}

let browser
try {
  const { chromium } = await import('playwright-core')
  // Playwright defaults to chromiumSandbox=false and otherwise adds --no-sandbox.
  // Keep the OS browser sandbox explicit; never weaken it to make seeding work.
  browser = await chromium.launch({
    executablePath: args.chrome,
    headless: true,
    chromiumSandbox: true,
  })
  // Pin the UI locale: the selectors below match English strings, and the app
  // localizes from the browser locale (a pt-BR host would render "Criar uma
  // conta gratuita" and the registration flow would time out).
  const context = await browser.newContext({ locale: 'en-US' })
  const page = await context.newPage()
  page.setDefaultTimeout(120_000)
  page.on('console', (message) => {
    const text = message.text()
    if (text.startsWith('[seed]')) console.log(text)
  })
  page.on('pageerror', (error) => console.error(`[seed pageerror] ${error.message}`))

  if (reused) await signIn(page)
  else await registerAccount(page)
  await waitForApplication(page)
  const result = await seed(page)

  const account = {
    schema: 1,
    baseUrl: base,
    apiUrl: `${base}/api`,
    websocketUrl: `${base.replace(/^http/, 'ws')}/api`,
    email,
    password,
    notes: 300,
    tags: 20,
    longNotes: 5,
    longNoteBytes: 50 * 1024,
  }
  fs.mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 })
  fs.writeFileSync(out, `${JSON.stringify(account, null, 2)}\n`, { mode: 0o600 })
  fs.chmodSync(out, 0o600)
  const reportPath = path.join(path.dirname(out), 'seed-report.json')
  fs.writeFileSync(
    reportPath,
    `${JSON.stringify({ schema: 1, timestamp: new Date().toISOString(), baseUrl: base, email, result }, null, 2)}\n`,
    { mode: 0o600 },
  )
  console.log(JSON.stringify({ ok: true, account: out, report: reportPath, email, result }, null, 2))
} catch (error) {
  console.error(error?.stack || error)
  console.error('Discard the disposable server/database before retrying with a new account.')
  process.exitCode = 1
} finally {
  if (browser) await browser.close().catch(() => {})
}
