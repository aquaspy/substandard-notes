import { TimerInterface } from '@standardnotes/time'

import { ValetTokenRepositoryInterface } from '../../Domain/ValetToken/ValetTokenRepositoryInterface'

export class InMemoryValetTokenRepository implements ValetTokenRepositoryInterface {
  private readonly VALET_TOKEN_PREFIX = 'vt'
  private readonly VALET_TOKEN_DEFAULT_TTL = 60 * 60 * 24

  private usedTokensMap: Map<string, string> = new Map()
  private usedTokensTTLMap: Map<string, number> = new Map()

  constructor(private timer: TimerInterface) {}

  async markAsUsed(valetToken: string): Promise<void> {
    this.invalidateStaleTokens()

    this.usedTokensMap.set(`${this.VALET_TOKEN_PREFIX}:${valetToken}`, 'used')
    this.usedTokensTTLMap.set(
      `${this.VALET_TOKEN_PREFIX}:${valetToken}`,
      +this.timer.getUTCDateNSecondsAhead(this.VALET_TOKEN_DEFAULT_TTL) / 1000,
    )
  }

  async isUsed(valetToken: string): Promise<boolean> {
    this.invalidateStaleTokens()

    return this.usedTokensMap.get(`${this.VALET_TOKEN_PREFIX}:${valetToken}`) === 'used'
  }

  private invalidateStaleTokens(): void {
    const now = this.timer.getTimestampInSeconds()
    for (const [key, value] of this.usedTokensTTLMap.entries()) {
      if (value < now) {
        this.usedTokensMap.delete(key)
        this.usedTokensTTLMap.delete(key)
      }
    }
  }
}
