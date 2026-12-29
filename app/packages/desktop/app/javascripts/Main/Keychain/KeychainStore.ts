import fs from 'fs'
import path from 'path'
import { assertSecureSafeStorageCiphertext, type SafeStoragePlatform } from './SafeStorageBackend'

export interface DecryptedString {
  result: string
  shouldReEncrypt: boolean
}

export interface SafeStorageAdapter {
  isEncryptionAvailable(): Promise<boolean>
  encryptString(plainText: string): Promise<Buffer>
  decryptString(encrypted: Buffer): Promise<DecryptedString>
}

type KeychainFile = {
  version: 1
  encrypted: string
}

const availabilityProbe = 'substandard-notes-safe-storage-probe'

export class KeychainStore {
  private availabilityCheck: Promise<void> | undefined

  constructor(
    private readonly filePath: string,
    private readonly platform: SafeStoragePlatform,
    private readonly safeStorage: SafeStorageAdapter,
  ) {}

  async checkAvailable(): Promise<void> {
    this.availabilityCheck ??= this.performAvailabilityCheck().catch((error) => {
      this.availabilityCheck = undefined
      throw error
    })

    return this.availabilityCheck
  }

  private async performAvailabilityCheck(): Promise<void> {
    if (!(await this.safeStorage.isEncryptionAvailable())) {
      throw new Error(
        `Electron safeStorage encryption is not available on ${this.platform}; refusing to store secrets in plaintext.`,
      )
    }

    if (this.platform === 'linux') {
      const probe = await this.safeStorage.encryptString(availabilityProbe)
      assertSecureSafeStorageCiphertext(this.platform, probe)
    }
  }

  async get(): Promise<unknown> {
    await this.checkAvailable()

    const encryptedValue = this.readEncryptedValue()
    if (encryptedValue === undefined) {
      return undefined
    }

    const decrypted = await this.decrypt(encryptedValue)
    const value = JSON.parse(decrypted.result)
    if (decrypted.shouldReEncrypt) {
      await this.set(value)
    }
    return value
  }

  async set(value: unknown): Promise<void> {
    await this.checkAvailable()

    const plainText = JSON.stringify(value)
    const encrypted = await this.safeStorage.encryptString(plainText)
    assertSecureSafeStorageCiphertext(this.platform, encrypted)
    const serialized = JSON.stringify({ version: 1, encrypted: encrypted.toString('base64') } satisfies KeychainFile)
    const directory = path.dirname(this.filePath)
    const temporaryPath = path.join(
      directory,
      `.${path.basename(this.filePath)}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`,
    )

    fs.mkdirSync(directory, { recursive: true })

    try {
      this.writeFileAtomically(temporaryPath, serialized)
      const verified = await this.decrypt(this.readEncryptedValueFromPath(temporaryPath))
      if (verified.result !== plainText) {
        throw new Error('Safe storage verification failed after writing keychain data.')
      }
      fs.renameSync(temporaryPath, this.filePath)
      this.fsyncDirectory(directory)
    } catch (error) {
      try {
        fs.rmSync(temporaryPath, { force: true })
      } catch {
        /* best effort cleanup */
      }
      throw error
    }
  }

  async clear(): Promise<boolean> {
    try {
      fs.rmSync(this.filePath, { force: true })
      return true
    } catch {
      return false
    }
  }

  private writeFileAtomically(temporaryPath: string, contents: string): void {
    const fd = fs.openSync(temporaryPath, 'wx', 0o600)
    try {
      fs.writeFileSync(fd, contents, 'utf8')
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
  }

  private fsyncDirectory(directory: string): void {
    try {
      const fd = fs.openSync(directory, 'r')
      try {
        fs.fsyncSync(fd)
      } finally {
        fs.closeSync(fd)
      }
    } catch {
      /* Directory fsync is not supported on every platform. */
    }
  }

  private async decrypt(encryptedValue: string): Promise<DecryptedString> {
    const encrypted = Buffer.from(encryptedValue, 'base64')
    assertSecureSafeStorageCiphertext(this.platform, encrypted)

    return this.safeStorage.decryptString(encrypted)
  }

  private readEncryptedValue(): string | undefined {
    if (!fs.existsSync(this.filePath)) {
      return undefined
    }

    return this.readEncryptedValueFromPath(this.filePath)
  }

  private readEncryptedValueFromPath(filePath: string): string {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<KeychainFile>
    if (parsed.version !== 1 || typeof parsed.encrypted !== 'string') {
      throw new Error('Keychain file is malformed.')
    }
    return parsed.encrypted
  }
}
