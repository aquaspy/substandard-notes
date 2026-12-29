import test from 'ava'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { KeychainStore, SafeStorageAdapter } from '../app/javascripts/Main/Keychain/KeychainStore'
import {
  assertSecureSafeStorageCiphertext,
  hasSecureLinuxAsyncCiphertext,
} from '../app/javascripts/Main/Keychain/SafeStorageBackend'

class FakeSafeStorage implements SafeStorageAdapter {
  public encryptCalls = 0
  public shouldReEncrypt = false
  public encryptGate: Promise<void> | undefined
  public encryptShouldFail = false
  public encryptEntered: Promise<void>
  private resolveEncryptEntered: () => void = () => {}

  constructor(
    public available = true,
    public cipherPrefix = 'v11',
  ) {
    this.encryptEntered = new Promise<void>((resolve) => {
      this.resolveEncryptEntered = resolve
    })
  }

  async isEncryptionAvailable(): Promise<boolean> {
    return this.available
  }

  async encryptString(plainText: string): Promise<Buffer> {
    this.encryptCalls++
    this.resolveEncryptEntered()
    await this.encryptGate
    if (this.encryptShouldFail) {
      throw new Error('encryption failed')
    }
    return Buffer.from(`${this.cipherPrefix}encrypted:${plainText}`, 'utf8')
  }

  async decryptString(encrypted: Buffer) {
    const value = encrypted.toString('utf8')
    const prefix = `${this.cipherPrefix}encrypted:`
    if (!value.startsWith(prefix)) {
      throw new Error('bad ciphertext')
    }
    return { result: value.slice(prefix.length), shouldReEncrypt: this.shouldReEncrypt }
  }
}

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'substandard-notes-keychain-'))

test('only accepts the Linux async keyring ciphertext tags', (t) => {
  t.true(hasSecureLinuxAsyncCiphertext(Buffer.from('v11ciphertext')))
  t.true(hasSecureLinuxAsyncCiphertext(Buffer.from('v12ciphertext')))
  t.false(hasSecureLinuxAsyncCiphertext(Buffer.from('v10ciphertext')))
  t.false(hasSecureLinuxAsyncCiphertext(Buffer.from('ciphertext')))

  t.notThrows(() => assertSecureSafeStorageCiphertext('linux', Buffer.from('v11ciphertext')))
  t.notThrows(() => assertSecureSafeStorageCiphertext('linux', Buffer.from('v12ciphertext')))
  t.throws(() => assertSecureSafeStorageCiphertext('linux', Buffer.from('v10ciphertext')), {
    message: /Refusing to use Electron safeStorage/,
  })
})

test('rejects Linux async fallback to the hardcoded v10 key and writes nothing', async (t) => {
  const root = tempDir()
  const filePath = path.join(root, 'keychain.safe.json')
  const store = new KeychainStore(filePath, 'linux', new FakeSafeStorage(true, 'v10'))

  await t.throwsAsync(() => store.checkAvailable(), { message: /Refusing to use Electron safeStorage/ })
  await t.throwsAsync(() => store.set({ secret: 'value' }), { message: /Refusing to use Electron safeStorage/ })
  t.false(fs.existsSync(filePath))
})

test('rejects unavailable safeStorage encryption on every platform', async (t) => {
  const root = tempDir()
  const store = new KeychainStore(path.join(root, 'keychain.safe.json'), 'darwin', new FakeSafeStorage(false))

  await t.throwsAsync(() => store.set({ secret: 'value' }), { message: /encryption is not available/ })
})

test('non-Linux platforms do not require the Linux keyring ciphertext tag', async (t) => {
  const root = tempDir()
  const filePath = path.join(root, 'keychain.safe.json')
  const store = new KeychainStore(filePath, 'darwin', new FakeSafeStorage(true, 'v10'))
  const value = { identifier: { version: '004', masterKey: 'secret' } }

  await store.set(value)
  t.deepEqual(await store.get(), value)

  t.notThrows(() => assertSecureSafeStorageCiphertext('win32', Buffer.from('v10ciphertext')))
  t.notThrows(() => assertSecureSafeStorageCiphertext('darwin', Buffer.from('ciphertext')))
})

test('round-trips a keychain value atomically with owner-only permissions', async (t) => {
  const root = tempDir()
  const filePath = path.join(root, 'keychain.safe.json')
  const store = new KeychainStore(filePath, 'linux', new FakeSafeStorage())

  t.is(await store.get(), undefined)

  const value = { identifier: { version: '004', masterKey: 'secret' } }
  await store.set(value)

  t.true(fs.existsSync(filePath))
  if (process.platform !== 'win32') {
    t.is(fs.statSync(filePath).mode & 0o777, 0o600)
  }
  t.deepEqual(await store.get(), value)
  t.false(fs.readdirSync(root).some((name) => name.endsWith('.tmp')))

  t.true(await store.clear())
  t.false(fs.existsSync(filePath))
  t.is(await store.get(), undefined)
})

test('re-encrypts the keychain file when safeStorage asks for it', async (t) => {
  const root = tempDir()
  const filePath = path.join(root, 'keychain.safe.json')
  const safeStorage = new FakeSafeStorage(true, 'v11')
  const store = new KeychainStore(filePath, 'linux', safeStorage)
  const value = { identifier: { version: '004', masterKey: 'secret' } }

  await store.set(value)
  const encryptCallsAfterSet = safeStorage.encryptCalls
  safeStorage.shouldReEncrypt = true

  t.deepEqual(await store.get(), value)
  t.is(safeStorage.encryptCalls, encryptCallsAfterSet + 1)
  if (process.platform !== 'win32') {
    t.is(fs.statSync(filePath).mode & 0o777, 0o600)
  }
})

test('rejects malformed or corrupted keychain files instead of returning garbage', async (t) => {
  const root = tempDir()
  const filePath = path.join(root, 'keychain.safe.json')
  const store = new KeychainStore(filePath, 'linux', new FakeSafeStorage())

  fs.writeFileSync(filePath, JSON.stringify({ version: 1, encrypted: Buffer.from('broken').toString('base64') }))
  await t.throwsAsync(() => store.get(), { message: /Refusing to use Electron safeStorage/ })

  fs.writeFileSync(filePath, JSON.stringify({ version: 1, encrypted: Buffer.from('v11broken').toString('base64') }))
  await t.throwsAsync(() => store.get(), { message: /bad ciphertext/ })

  fs.writeFileSync(filePath, JSON.stringify({ version: 2, encrypted: 'abc' }))
  await t.throwsAsync(() => store.get(), { message: /malformed/ })
})

test('clear() racing an in-flight set() does not resurrect the secret', async (t) => {
  const root = tempDir()
  const filePath = path.join(root, 'keychain.safe.json')
  const safeStorage = new FakeSafeStorage()
  let releaseEncrypt: () => void = () => {}
  safeStorage.encryptGate = new Promise<void>((resolve) => {
    releaseEncrypt = resolve
  })
  const store = new KeychainStore(filePath, 'linux', safeStorage)

  const setPromise = store.set({ secret: 'value' })
  // Wait until set() is actually inside encryptString() (the Linux
  // availability probe) before starting clear(), so clear() genuinely
  // races an in-flight encryption instead of merely being queued after
  // a set() that has not run yet.
  await safeStorage.encryptEntered
  t.is(safeStorage.encryptCalls, 1)
  const clearPromise = store.clear()
  releaseEncrypt()

  await setPromise
  t.true(await clearPromise)
  t.false(fs.existsSync(filePath))
  t.is(await store.get(), undefined)
})

test('get() returns the decrypted value when re-encryption fails', async (t) => {
  const root = tempDir()
  const filePath = path.join(root, 'keychain.safe.json')
  const safeStorage = new FakeSafeStorage(true, 'v11')
  const store = new KeychainStore(filePath, 'linux', safeStorage)
  const value = { identifier: { version: '004', masterKey: 'secret' } }

  await store.set(value)
  safeStorage.shouldReEncrypt = true
  safeStorage.encryptShouldFail = true

  t.deepEqual(await store.get(), value)
  t.true(fs.existsSync(filePath))
})

test('scrubs a refused Linux v10 keychain file and its orphan temp files', async (t) => {
  const root = tempDir()
  const filePath = path.join(root, 'keychain.safe.json')
  const store = new KeychainStore(filePath, 'linux', new FakeSafeStorage())

  fs.writeFileSync(
    filePath,
    JSON.stringify({ version: 1, encrypted: Buffer.from('v10encrypted:secret').toString('base64') }),
  )
  fs.writeFileSync(path.join(root, '.keychain.safe.json.999.111.tmp'), 'leftover')

  await t.throwsAsync(() => store.get(), { message: /Refusing to use Electron safeStorage/ })

  t.false(fs.existsSync(filePath))
  t.false(fs.readdirSync(root).some((name) => name.endsWith('.tmp')))
})

test('clear() removes orphaned temporary files', async (t) => {
  const root = tempDir()
  const filePath = path.join(root, 'keychain.safe.json')
  const store = new KeychainStore(filePath, 'linux', new FakeSafeStorage())

  await store.set({ secret: 'value' })
  fs.writeFileSync(path.join(root, '.keychain.safe.json.111.222.tmp'), 'leftover')
  fs.writeFileSync(path.join(root, '.keychain.safe.json.333.444.tmp'), 'leftover')

  t.true(await store.clear())
  t.deepEqual(fs.readdirSync(root), [])
})
