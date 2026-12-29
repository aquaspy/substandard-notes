import test from 'ava'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { KeychainStore, SafeStorageAdapter } from '../app/javascripts/Main/Keychain/KeychainStore'
import {
  assertSafeStorageBackend,
  isAllowedLinuxSafeStorageBackend,
} from '../app/javascripts/Main/Keychain/SafeStorageBackend'

class FakeSafeStorage implements SafeStorageAdapter {
  public encryptCalls = 0
  public shouldReEncrypt = false

  constructor(
    public backend = 'gnome_libsecret',
    public available = true,
  ) {}

  async isEncryptionAvailable(): Promise<boolean> {
    return this.available
  }

  async encryptString(plainText: string): Promise<Buffer> {
    this.encryptCalls++
    return Buffer.from(`encrypted:${plainText}`, 'utf8')
  }

  async decryptString(encrypted: Buffer) {
    const value = encrypted.toString('utf8')
    if (!value.startsWith('encrypted:')) {
      throw new Error('bad ciphertext')
    }
    return { result: value.slice('encrypted:'.length), shouldReEncrypt: this.shouldReEncrypt }
  }

  getSelectedStorageBackend(): string {
    return this.backend
  }
}

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'substandard-notes-keychain-'))

test('allows only real OS keyring backends on Linux', (t) => {
  t.true(isAllowedLinuxSafeStorageBackend('gnome_libsecret'))
  t.true(isAllowedLinuxSafeStorageBackend('kwallet'))
  t.true(isAllowedLinuxSafeStorageBackend('kwallet5'))
  t.true(isAllowedLinuxSafeStorageBackend('kwallet6'))

  t.false(isAllowedLinuxSafeStorageBackend('basic_text'))
  t.false(isAllowedLinuxSafeStorageBackend('unknown'))
  t.false(isAllowedLinuxSafeStorageBackend('plaintext'))
})

test('rejects basic_text and unknown backends on Linux and writes nothing', async (t) => {
  const root = tempDir()
  const filePath = path.join(root, 'keychain.safe.json')

  for (const backend of ['basic_text', 'unknown']) {
    const store = new KeychainStore(filePath, 'linux', new FakeSafeStorage(backend))

    await t.throwsAsync(() => store.checkAvailable(), { message: /Refusing to use Electron safeStorage backend/ })
    await t.throwsAsync(() => store.set({ secret: 'value' }), { message: /Refusing to use Electron safeStorage/ })
    t.false(fs.existsSync(filePath))
  }
})

test('rejects unavailable safeStorage encryption on every platform', async (t) => {
  const root = tempDir()
  const store = new KeychainStore(
    path.join(root, 'keychain.safe.json'),
    'darwin',
    new FakeSafeStorage('unknown', false),
  )

  await t.throwsAsync(() => store.set({ secret: 'value' }), { message: /encryption is not available/ })
})

test('round-trips a keychain value atomically with owner-only permissions', async (t) => {
  const root = tempDir()
  const filePath = path.join(root, 'keychain.safe.json')
  const store = new KeychainStore(filePath, 'linux', new FakeSafeStorage('kwallet6'))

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
  const safeStorage = new FakeSafeStorage('gnome_libsecret')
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
  await t.throwsAsync(() => store.get(), { message: /bad ciphertext/ })

  fs.writeFileSync(filePath, JSON.stringify({ version: 2, encrypted: 'abc' }))
  await t.throwsAsync(() => store.get(), { message: /malformed/ })
})

test('non-Linux platforms do not require a Linux keyring backend', (t) => {
  t.notThrows(() => assertSafeStorageBackend('darwin', 'unknown'))
  t.notThrows(() => assertSafeStorageBackend('win32', 'basic_text'))
  t.throws(() => assertSafeStorageBackend('linux', 'basic_text'))
})

test('non-Linux stores do not query the Linux-only backend selector', async (t) => {
  const root = tempDir()
  const safeStorage = new FakeSafeStorage()
  safeStorage.getSelectedStorageBackend = () => {
    throw new Error('Linux backend selector should not be called on darwin')
  }
  const store = new KeychainStore(path.join(root, 'keychain.safe.json'), 'darwin', safeStorage)

  await t.notThrowsAsync(() => store.checkAvailable())
})
