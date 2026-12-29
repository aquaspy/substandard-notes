export type SafeStoragePlatform = NodeJS.Platform

/**
 * Chromium's asynchronous safeStorage only uses the OS keyring providers
 * (Secret Service / KWallet via FreedesktopSecretKeyProvider, or the XDG
 * Secret portal) on Linux when it emits a `v11` or `v12` ciphertext tag. Its
 * `PosixKeyProvider` fallback uses a hardcoded password and emits `v10`.
 * Electron's `getSelectedStorageBackend()` describes the deprecated synchronous
 * API instead, so it can report `basic_text` on desktops the sync detector does
 * not recognise (for example Hyprland) even while the async API is using the
 * real keyring, or report `kwallet6` while the async keyring is unusable and
 * silently falls back to `v10`.
 */
export const LinuxAsyncSafeStorageCiphertextPrefixes = ['v11', 'v12'] as const

export function hasSecureLinuxAsyncCiphertext(encrypted: Buffer): boolean {
  const prefix = encrypted.subarray(0, 3).toString('latin1')

  return (LinuxAsyncSafeStorageCiphertextPrefixes as readonly string[]).includes(prefix)
}

export function assertSecureSafeStorageCiphertext(platform: SafeStoragePlatform, encrypted: Buffer): void {
  if (platform !== 'linux') {
    return
  }

  if (!hasSecureLinuxAsyncCiphertext(encrypted)) {
    throw new Error(
      'Refusing to use Electron safeStorage asynchronous encryption on Linux without a working OS keyring. ' +
        'The ciphertext was not produced by the Secret Service/KWallet key provider; basic_text/plaintext storage is not allowed.',
    )
  }
}
