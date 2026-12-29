#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchBrowser, openGoldenPage, startStaticServer } from './browser.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_FIXTURE = path.join(HERE, 'fixtures/v004-4d31196.json')
const FIXTURE_PATH = process.env.GOLDEN_CRYPTO_FIXTURE || DEFAULT_FIXTURE

if (!fs.existsSync(FIXTURE_PATH)) {
  console.error(`Missing golden fixture: ${FIXTURE_PATH}`)
  process.exit(1)
}

const fixture = JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8'))

let staticServer
let browser
try {
  staticServer = await startStaticServer()
  browser = await launchBrowser()
  const { page, errors, externalRequests, context } = await openGoldenPage(browser, staticServer.origin)

  const result = await page.evaluate(async (fixture) => {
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
    const canonicalJson = (value) => JSON.stringify(canonical(value))
    const failures = []
    const checks = []
    const check = (name, condition, detail) => {
      checks.push(name)
      if (!condition) {
        failures.push(detail ? `${name}: ${detail}` : name)
      }
    }
    const has004Format = (value) => typeof value === 'string' && value.startsWith('004:') && value.split(':').length === 5

    localStorage.clear()
    const verifyContext = await Factory.createAppContext({
      identifier: 'GoldenVerify',
      crypto: new SNWebCrypto(),
    })
    verifyContext.disableSubscriptionFetching()
    await verifyContext.launch()
    const application = verifyContext.application
    const decryptBackupFile = application.dependencies.get(TYPES.DecryptBackupFile)

    const decryptAndCompare = async (label, backup) => {
      const result = await decryptBackupFile.execute(backup, fixture.account.password)
      if (result.isFailed()) {
        check(`${label}: decrypt succeeds`, false, result.getError())
        return
      }
      const payloads = result.getValue()
      const byUuid = new Map(payloads.map((payload) => [payload.uuid, payload]))
      check(`${label}: decrypted payload count`, payloads.length >= fixture.expected_items.length, `got ${payloads.length}, expected at least ${fixture.expected_items.length}`)
      for (const expected of fixture.expected_items) {
        const decrypted = byUuid.get(expected.uuid)
        if (!decrypted) {
          check(`${label}: payload ${expected.uuid} exists`, false)
          continue
        }
        check(`${label}: payload ${expected.uuid} has no errorDecrypting`, !decrypted.errorDecrypting)
        check(
          `${label}: payload ${expected.uuid} content_type`,
          decrypted.content_type === expected.content_type,
          `${decrypted.content_type} !== ${expected.content_type}`,
        )
        check(
          `${label}: payload ${expected.uuid} plaintext`,
          canonicalJson(decrypted.content) === canonicalJson(expected.content),
          `plaintext mismatch for ${expected.content_type}`,
        )
      }
    }

    const storedBackup = {
      version: fixture.encrypted_backup.version,
      keyParams: fixture.account.keyParams,
      items: fixture.items,
    }

    check('fixture uses protocol 004', fixture.encrypted_backup.version === '004', fixture.encrypted_backup.version)
    for (const item of fixture.items) {
      check(`stored ${item.uuid} content is 004`, has004Format(item.content))
      check(`stored ${item.uuid} enc_item_key is 004`, has004Format(item.enc_item_key))
      if (item.content_type === ContentType.TYPES.Note || item.content_type === ContentType.TYPES.Tag) {
        check(`stored ${item.uuid} has items_key_id`, typeof item.items_key_id === 'string' && item.items_key_id.length > 0)
      }
    }
    for (const item of fixture.encrypted_backup.items) {
      check(`backup ${item.uuid} content is 004`, has004Format(item.content))
      check(`backup ${item.uuid} enc_item_key is 004`, has004Format(item.enc_item_key))
    }

    await decryptAndCompare('stored payloads', storedBackup)
    await decryptAndCompare('encrypted backup', fixture.encrypted_backup)

    const storedResult = await decryptBackupFile.execute(storedBackup, fixture.account.password)
    const storedPayloads = storedResult.isFailed() ? [] : storedResult.getValue()
    const decryptedItemsKeyPayload = storedPayloads.find(
      (item) => item.content_type === ContentType.TYPES.ItemsKey && !item.errorDecrypting,
    )
    check('fixture contains a decryptable items key', Boolean(decryptedItemsKeyPayload))
    if (!decryptedItemsKeyPayload) {
      return { checks: checks.length, failures }
    }
    const itemsKeyItem = CreateDecryptedItemFromPayload(decryptedItemsKeyPayload)
    const operator = application.dependencies.get(TYPES.EncryptionOperators).operatorForVersion(ProtocolVersion.V004)
    const payload = Factory.createNotePayload('golden-roundtrip', 'Round trip through real libsodium 🔐')
    const encrypted = await operator.generateEncryptedParameters(payload, itemsKeyItem)
    check('round-trip ciphertext is 004', has004Format(encrypted.content))
    check('round-trip content key is 004', has004Format(encrypted.enc_item_key))
    check('round-trip items_key_id', encrypted.items_key_id === decryptedItemsKeyPayload.uuid)
    const decrypted = await operator.generateDecryptedParameters(encrypted, itemsKeyItem)
    check('round-trip has no errorDecrypting', !decrypted.errorDecrypting)
    check(
      'round-trip plaintext matches',
      canonicalJson(decrypted.content) === canonicalJson(payload.content),
      `${canonicalJson(decrypted.content)} !== ${canonicalJson(payload.content)}`,
    )

    const tamperCases = [
      {
        name: 'tampered ciphertext fails',
        mutate: (item) => {
          const parts = item.content.split(':')
          const ciphertext = parts[2]
          const first = ciphertext[0] === 'A' ? 'B' : 'A'
          parts[2] = `${first}${ciphertext.slice(1)}`
          return { ...item, content: parts.join(':') }
        },
      },
      {
        name: 'tampered uuid/AAD fails',
        mutate: (item) => ({
          ...item,
          uuid: '00000000-0000-4000-8000-000000000001',
        }),
      },
    ]

    const tamperTarget = fixture.expected_items.find((item) => item.content_type === ContentType.TYPES.Note)
    for (const tamperCase of tamperCases) {
      const mutatedItems = fixture.items.map((item) => {
        if (item.uuid !== tamperTarget.uuid) return item
        return tamperCase.mutate(item)
      })
      const decryptedResult = await decryptBackupFile.execute(
        {
          version: fixture.encrypted_backup.version,
          keyParams: fixture.account.keyParams,
          items: mutatedItems,
        },
        fixture.account.password,
      )
      const payloads = decryptedResult.isFailed() ? [] : decryptedResult.getValue()
      const target = tamperCase.name.includes('uuid')
        ? payloads.find((item) => item.uuid === '00000000-0000-4000-8000-000000000001')
        : payloads.find((item) => item.uuid === tamperTarget.uuid)
      check(tamperCase.name, Boolean(target?.errorDecrypting), 'decrypt unexpectedly succeeded')
    }

    await Factory.safeDeinit(application)
    localStorage.clear()
    return { checks: checks.length, failures }
  }, fixture)

  if (externalRequests.length > 0) {
    result.failures.push(`external requests attempted: ${externalRequests.join(', ')}`)
  }
  if (errors.length > 0) {
    result.failures.push(`browser errors: ${errors.join('; ')}`)
  }

  await context.close()

  if (result.failures.length > 0) {
    console.error(`GOLDEN CRYPTO FAILED (${result.failures.length} failure(s) across ${result.checks} checks)`)
    for (const failure of result.failures.slice(0, 50)) {
      console.error(`- ${failure}`)
    }
    if (result.failures.length > 50) {
      console.error(`... and ${result.failures.length - 50} more`)
    }
    process.exitCode = 1
  } else {
    console.log(`GOLDEN CRYPTO OK (${result.checks} checks passed)`)
  }
} catch (error) {
  console.error(`GOLDEN CRYPTO ERROR: ${error.stack || error.message}`)
  process.exitCode = 1
} finally {
  if (browser) await browser.close()
  if (staticServer) await staticServer.close()
}
