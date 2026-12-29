export type SafeStoragePlatform = NodeJS.Platform

/**
 * Electron's safeStorage falls back to a hardcoded password on Linux when no
 * real OS keyring is selected (`basic_text`). Refuse that backend, and any
 * backend we do not recognise, instead of storing secrets with a key that is
 * not protected by the OS keyring.
 */
export function isAllowedLinuxSafeStorageBackend(backend: string): boolean {
  return backend === 'gnome_libsecret' || /^kwallet\d*$/.test(backend)
}

export function assertSafeStorageBackend(platform: SafeStoragePlatform, backend: string): void {
  if (platform !== 'linux') {
    return
  }

  if (!isAllowedLinuxSafeStorageBackend(backend)) {
    throw new Error(
      `Refusing to use Electron safeStorage backend "${backend}" on Linux. ` +
        'A real OS keyring (gnome_libsecret or kwallet*) is required; plaintext/basic_text storage is not allowed.',
    )
  }
}
