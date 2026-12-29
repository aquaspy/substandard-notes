import test from 'ava'
import {
  migrateKeychain,
  type KeychainMigrationBridge,
  type KeychainMigrationStorage,
} from '../app/javascripts/Renderer/MigrateKeychain'

class FakeStorage implements KeychainMigrationStorage {
  constructor(public values = new Map<string, string>()) {}

  getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }

  removeItem(key: string): void {
    this.values.delete(key)
  }
}

class FakeBridge implements KeychainMigrationBridge {
  public setCalls: unknown[] = []

  constructor(
    public existingValue: unknown = undefined,
    public getError: Error | undefined = undefined,
    public setError: Error | undefined = undefined,
  ) {}

  async getKeychainValue(): Promise<unknown> {
    if (this.getError) {
      throw this.getError
    }
    return this.existingValue
  }

  async setKeychainValue(value: unknown): Promise<void> {
    if (this.setError) {
      throw this.setError
    }
    this.setCalls.push(value)
    this.existingValue = value
  }
}

test('migrates the localStorage keychain into empty safeStorage', async (t) => {
  const value = { identifier: { version: '004', masterKey: 'secret' } }
  const storage = new FakeStorage(new Map([['keychain', JSON.stringify(value)]]))
  const bridge = new FakeBridge()

  await migrateKeychain(bridge, storage)

  t.deepEqual(bridge.setCalls, [value])
  t.deepEqual(bridge.existingValue, value)
  t.is(storage.getItem('keychain'), null)
})

test('never overwrites an existing safeStorage value with a stale localStorage value', async (t) => {
  const existingValue = { identifier: { version: '004', masterKey: 'current' } }
  const staleValue = { identifier: { version: '004', masterKey: 'stale' } }
  const storage = new FakeStorage(new Map([['keychain', JSON.stringify(staleValue)]]))
  const bridge = new FakeBridge(existingValue)

  await migrateKeychain(bridge, storage)

  t.deepEqual(bridge.setCalls, [])
  t.deepEqual(bridge.existingValue, existingValue)
  t.is(storage.getItem('keychain'), null)
})

test('does not throw when writing to safeStorage fails', async (t) => {
  const storage = new FakeStorage(new Map([['keychain', JSON.stringify({ secret: 'value' })]]))
  const bridge = new FakeBridge(undefined, undefined, new Error('keyring unavailable'))

  await t.notThrowsAsync(() => migrateKeychain(bridge, storage))
  t.not(storage.getItem('keychain'), null)
})

test('does not throw or overwrite when reading safeStorage fails', async (t) => {
  const storage = new FakeStorage(new Map([['keychain', JSON.stringify({ secret: 'value' })]]))
  const bridge = new FakeBridge(undefined, new Error('keyring unavailable'))

  await t.notThrowsAsync(() => migrateKeychain(bridge, storage))
  t.deepEqual(bridge.setCalls, [])
  t.not(storage.getItem('keychain'), null)
})

test('discards a malformed localStorage value without touching safeStorage', async (t) => {
  const storage = new FakeStorage(new Map([['keychain', 'not json{']]))
  const bridge = new FakeBridge()

  await t.notThrowsAsync(() => migrateKeychain(bridge, storage))
  t.deepEqual(bridge.setCalls, [])
  t.is(storage.getItem('keychain'), null)
})

test('does nothing when there is no localStorage keychain value', async (t) => {
  const storage = new FakeStorage()
  const bridge = new FakeBridge({ secret: 'value' })

  await migrateKeychain(bridge, storage)

  t.deepEqual(bridge.setCalls, [])
})
