import { Uuid } from '@standardnotes/domain-core'
import { SessionTokensCooldownRepositoryInterface } from '../../Domain/Session/SessionTokensCooldownRepositoryInterface'

interface CooldownTokens {
  hashedAccessToken: string
  hashedRefreshToken: string
  expiresAt: number
}

export class InMemorySessionTokensCooldownRepository implements SessionTokensCooldownRepositoryInterface {
  private readonly tokens = new Map<string, CooldownTokens>()

  async getHashedTokens(sessionUuid: Uuid): Promise<{ hashedAccessToken: string; hashedRefreshToken: string } | null> {
    const entry = this.tokens.get(sessionUuid.value)
    if (!entry) {
      return null
    }

    if (entry.expiresAt <= Date.now()) {
      this.tokens.delete(sessionUuid.value)

      return null
    }

    return {
      hashedAccessToken: entry.hashedAccessToken,
      hashedRefreshToken: entry.hashedRefreshToken,
    }
  }

  async setCooldown(dto: {
    sessionUuid: Uuid
    hashedAccessToken: string
    hashedRefreshToken: string
    cooldownPeriodInSeconds: number
  }): Promise<void> {
    const now = Date.now()
    for (const [sessionUuid, entry] of this.tokens) {
      if (entry.expiresAt <= now) {
        this.tokens.delete(sessionUuid)
      }
    }

    this.tokens.set(dto.sessionUuid.value, {
      hashedAccessToken: dto.hashedAccessToken,
      hashedRefreshToken: dto.hashedRefreshToken,
      expiresAt: now + dto.cooldownPeriodInSeconds * 1000,
    })
  }
}
