import { BrowserWindow, safeStorage } from 'electron'
import path from 'path'
import { Store } from '../Store/Store'
import { StoreKeys } from '../Store/StoreKeys'
import { Paths } from '../Types/Paths'
import { KeychainInterface } from './KeychainInterface'
import { KeychainStore } from './KeychainStore'

const keychainFileName = 'keychain.safe.json'

let keychainStore: KeychainStore | undefined

function getKeychainStore(): KeychainStore {
  keychainStore ??= new KeychainStore(path.join(Paths.userDataDir, keychainFileName), process.platform, {
    isEncryptionAvailable: () => safeStorage.isAsyncEncryptionAvailable(),
    encryptString: (plainText) => safeStorage.encryptStringAsync(plainText),
    decryptString: (encrypted) => safeStorage.decryptStringAsync(encrypted),
  })

  return keychainStore
}

async function ensureKeychainAccess(store: Store): Promise<BrowserWindow | undefined> {
  try {
    await getKeychainStore().checkAvailable()
  } catch (error) {
    /**
     * Never fall back to localStorage/plaintext or Electron's hardcoded-password
     * basic_text backend. Keep the native keychain path selected so the failure
     * surfaces instead of writing account keys without OS keyring protection.
     */
    console.error('Secure keychain is unavailable; refusing to fall back to plaintext storage.', error)
  }

  // Avoid a synchronous preferences write on every boot when the flag is
  // already set (the common case).
  if (store.get(StoreKeys.UseNativeKeychain) !== true) {
    store.set(StoreKeys.UseNativeKeychain, true)
  }
  return undefined
}

async function getKeychainValue(): Promise<unknown> {
  return getKeychainStore().get()
}

async function setKeychainValue(value: unknown): Promise<void> {
  return getKeychainStore().set(value)
}

async function clearKeychainValue(): Promise<boolean> {
  return getKeychainStore().clear()
}

export const Keychain: KeychainInterface = {
  ensureKeychainAccess,
  getKeychainValue,
  setKeychainValue,
  clearKeychainValue,
}
