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

  constructor(
    public available = true,
    public cipherPrefix = 'v11',
  ) {}

  async isEncryptionAvailable(): Promise<boolean> {
    return this.available
  }

  async encryptString(plainText: string): Promise<Buffer> {
    this.encryptCalls++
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
  t.is(fs.statSync(filePath).mode & 0o777, 0o600)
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
  t.is(fs.statSync(filePath).mode & 0o777, 0o600)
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
