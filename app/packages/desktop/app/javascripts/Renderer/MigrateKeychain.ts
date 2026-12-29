export interface KeychainMigrationBridge {
  getKeychainValue(): Promise<unknown>
  setKeychainValue(value: unknown): Promise<void>
}

export interface KeychainMigrationStorage {
  getItem(key: string): string | null
  removeItem(key: string): void
}

export async function migrateKeychain(
  remoteBridge: KeychainMigrationBridge,
  storage: KeychainMigrationStorage,
): Promise<void> {
  const key = 'keychain'

  try {
    const localStorageValue = storage.getItem(key)

    if (!localStorageValue) {
      return
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(localStorageValue)
    } catch {
      console.error('Discarding malformed keychain value from localStorage.')
      storage.removeItem(key)
      return
    }

    const existingValue = await remoteBridge.getKeychainValue()
    if (existingValue !== undefined && existingValue !== null) {
      storage.removeItem(key)
      return
    }

    console.warn('Migrating keychain from localStorage to safeStorage.')
    await remoteBridge.setKeychainValue(parsed)
    storage.removeItem(key)
  } catch (error) {
    console.error('Failed to migrate keychain from localStorage to safeStorage; continuing startup.', error)
  }
}
