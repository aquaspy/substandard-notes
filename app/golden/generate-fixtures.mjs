#!/usr/bin/env node
/**
 * Regenerates app/golden/fixtures/v004-<commit>.json from the current tree.
 *
 * Run once at the base commit (or before any crypto-affecting upgrade) while
 * the local sncrypto-web and snjs bundles are built:
 *
 *   cd app && node golden/generate-fixtures.mjs
 *
 * The script starts a disposable local home-server only to register the
 * synthetic fixture account. Nothing touches the real server/.env or database.
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { APP_ROOT, launchBrowser, openGoldenPage, startStaticServer } from './browser.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(APP_ROOT, '..')
const FIXTURE_COMMIT = process.env.GOLDEN_GENERATOR_COMMIT || '4d31196'
const FIXTURE_PATH = path.join(HERE, 'fixtures', `v004-${FIXTURE_COMMIT}.json`)
const EMAIL = 'golden-v004@example.invalid'
const PASSWORD = 'golden-fixture-password-004'

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'))
}

function startDisposableHomeServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sn-golden-server-'))
  const dbPath = path.join(tmpDir, 'home_server.sqlite')
  const uploadsPath = path.join(tmpDir, 'uploads')
  const envFile = [
    'PORT=3123',
    'E2E_TESTING=true',
    `DB_SQLITE_DATABASE_PATH=${dbPath}`,
    `FILE_UPLOAD_PATH=${uploadsPath}`,
    'JWT_SECRET=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    'AUTH_JWT_SECRET=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    'ENCRYPTION_SERVER_KEY=cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
    'PSEUDO_KEY_PARAMS_KEY=dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
    'VALET_TOKEN_SECRET=eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
    'COOKIE_DOMAIN=localhost',
    'COOKIE_SECURE=false',
    'COOKIE_SAME_SITE=Lax',
    'LOG_LEVEL=error',
  ].join('\n')
  fs.writeFileSync(path.join(tmpDir, '.env'), `${envFile}\n`)

  const pnpPath = path.join(REPO_ROOT, 'server/.pnp.cjs')
  const serverEntry = path.join(REPO_ROOT, 'server/packages/home-server/dist/bin/server.js')
  if (!fs.existsSync(serverEntry)) {
    throw new Error('home-server is not built. Run: cd server && yarn build')
  }

  const child = spawn(process.execPath, ['--require', pnpPath, serverEntry], {
    cwd: tmpDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, NODE_ENV: 'production' },
  })
  let output = ''
  child.stdout.on('data', (chunk) => (output += chunk.toString()))
  child.stderr.on('data', (chunk) => (output += chunk.toString()))

  const stop = async () => {
    if (!child.killed) {
      child.kill('SIGTERM')
      await new Promise((resolve) => setTimeout(resolve, 300))
      if (!child.killed) child.kill('SIGKILL')
    }
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }

  return { child, stop, getOutput: () => output }
}

async function waitForHealthcheck(url, child, getOutput) {
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`home-server exited early with code ${child.exitCode}:\n${getOutput()}`)
    }
    try {
      const response = await fetch(`${url}/healthcheck`)
      if (response.ok) return
    } catch {
      // wait for boot
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`home-server did not become healthy at ${url}:\n${getOutput()}`)
}

const server = startDisposableHomeServer()
let browser
let staticServer
try {
  await waitForHealthcheck('http://localhost:3123', server.child, server.getOutput)
  staticServer = await startStaticServer()
  browser = await launchBrowser()
  const { page, errors, externalRequests, context } = await openGoldenPage(browser, staticServer.origin, [
    'http://localhost:3123',
  ])

  const fixture = await page.evaluate(
    async ({ email, password }) => {
      const Factory = await import('/packages/snjs/mocha/lib/factory.js')
      const canonical = (value) => {
        if (Array.isArray(value)) return value.map(canonical)
        if (value && typeof value === 'object') {
          return Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((key) => [key, canonical(value[key])]),
          )
        }
        return value
      }

      localStorage.clear()
      const appContext = await Factory.createAppContext({
        identifier: 'GoldenGen',
        crypto: new SNWebCrypto(),
        email,
        password,
      })
      await appContext.launch()
      await appContext.register()
      const application = appContext.application

      const noteSpecs = [
        { title: 'golden-ascii', text: 'Plain ASCII text: The quick brown fox jumps over the lazy dog. 0123456789.' },
        { title: 'golden-unicode', text: 'Unicode and emoji: café, naïve, 日本語, Привет, مرحبا, 🚀🔐✨.' },
        {
          title: 'golden-long',
          text: Array.from({ length: 400 }, (_, index) => `line ${index + 1}: ${'abcdefghij'.repeat(8)}`).join('\n'),
        },
        {
          title: 'golden-html',
          text: '<h1>Golden HTML</h1><p><strong>Bold</strong> and <em>italic</em> and <a href="https://example.invalid/">link</a></p><script>window.__goldenXss = true</script>',
        },
      ]

      const notes = []
      for (const spec of noteSpecs) {
        const payload = Factory.createNotePayload(spec.title, spec.text)
        const item = await application.mutator.emitItemFromPayload(payload, PayloadEmitSource.LocalChanged)
        await application.mutator.setItemDirty(item)
        notes.push(application.items.findItem(item.uuid))
      }

      const tag1 = await Factory.createMappedTag(application, { title: 'golden-tag' })
      await application.mutator.setItemDirty(tag1)
      await application.mutator.changeItem(tag1, (mutator) => {
        mutator.e2ePendingRefactor_addItemAsRelationship(notes[0])
      })

      const tag2 = await Factory.createMappedTag(application, { title: 'golden-secondary' })
      await application.mutator.setItemDirty(tag2)

      await application.sync.sync({ checkIntegrity: true, awaitAll: true })
      await application.storage.awaitPersist()

      const rawPayloads = await application.storage.getAllRawPayloads()
      const expected = []
      for (const raw of rawPayloads) {
        const item = application.items.findItem(raw.uuid)
        if (!item) {
          throw new Error(`No decrypted item for raw payload ${raw.uuid}`)
        }
        expected.push({
          uuid: raw.uuid,
          content_type: raw.content_type,
          content: canonical(item.content),
          deleted: Boolean(raw.deleted),
        })
      }

      const backupResult = await application.createEncryptedBackupFile.execute({ skipAuthorization: true })
      if (backupResult.isFailed()) {
        throw new Error(`Failed to create encrypted backup: ${backupResult.getError()}`)
      }
      const backup = backupResult.getValue()
      const keyParams = application.encryption.getRootKeyParams()?.getPortableValue()
      if (!keyParams) {
        throw new Error('Missing portable keyParams')
      }

      localStorage.clear()
      return {
        fixture: {
          generator_commit: '4d31196',
          generated_at: new Date().toISOString(),
          account: { email, password, keyParams },
          encrypted_backup: backup,
          items: rawPayloads,
          expected_items: expected,
        },
      }
    },
    { email: EMAIL, password: PASSWORD },
  )

  if (externalRequests.length > 0) {
    throw new Error(`The fixture page attempted external requests: ${externalRequests.join(', ')}`)
  }
  if (errors.length > 0) {
    throw new Error(`Browser errors while generating fixtures: ${errors.join('; ')}`)
  }

  const appPackage = readJson(path.join(APP_ROOT, 'package.json'))
  const snjsPackage = readJson(path.join(APP_ROOT, 'packages/snjs/package.json'))
  const sncryptoPackage = readJson(path.join(APP_ROOT, 'packages/sncrypto-web/package.json'))
  const sncryptoManifest = readJson(path.join(APP_ROOT, 'packages/sncrypto-web/package.json'))
  const libsodiumLock = fs.readFileSync(path.join(APP_ROOT, 'yarn.lock'), 'utf8')
  const libsodiumVersion = libsodiumLock.match(/"libsodium-wrappers@npm:0\.7\.10"/) ? '0.7.10' : undefined

  const output = {
    generator_commit: FIXTURE_COMMIT,
    generated_at: fixture.fixture.generated_at,
    versions: {
      'libsodium-wrappers': libsodiumVersion || sncryptoManifest.dependencies['libsodium-wrappers'],
      'sncrypto-web': sncryptoPackage.version,
      snjs: snjsPackage.version,
      app: appPackage.version,
      protocol: '004',
    },
    account: fixture.fixture.account,
    encrypted_backup: fixture.fixture.encrypted_backup,
    items: fixture.fixture.items,
    expected_items: fixture.fixture.expected_items,
  }

  fs.mkdirSync(path.dirname(FIXTURE_PATH), { recursive: true })
  fs.writeFileSync(FIXTURE_PATH, `${JSON.stringify(output, null, 2)}\n`)
  console.log(`Wrote ${path.relative(REPO_ROOT, FIXTURE_PATH)} (${output.items.length} encrypted items)`)
  await context.close()
} finally {
  if (browser) await browser.close()
  if (staticServer) await staticServer.close()
  await server.stop()
}
