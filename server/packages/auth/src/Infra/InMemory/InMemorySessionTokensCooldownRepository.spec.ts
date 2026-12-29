import { Uuid } from '@standardnotes/domain-core'

import { InMemorySessionTokensCooldownRepository } from './InMemorySessionTokensCooldownRepository'

describe('InMemorySessionTokensCooldownRepository', () => {
  const sessionUuid = () => Uuid.create('00000000-0000-0000-0000-000000000000').getValue()

  afterEach(() => {
    jest.useRealTimers()
  })

  it('stores tokens during the cooldown period', async () => {
    const repository = new InMemorySessionTokensCooldownRepository()

    await repository.setCooldown({
      sessionUuid: sessionUuid(),
      hashedAccessToken: 'access-hash',
      hashedRefreshToken: 'refresh-hash',
      cooldownPeriodInSeconds: 120,
    })

    await expect(repository.getHashedTokens(sessionUuid())).resolves.toEqual({
      hashedAccessToken: 'access-hash',
      hashedRefreshToken: 'refresh-hash',
    })
  })

  it('expires tokens after the cooldown period', async () => {
    jest.useFakeTimers()
    const repository = new InMemorySessionTokensCooldownRepository()

    await repository.setCooldown({
      sessionUuid: sessionUuid(),
      hashedAccessToken: 'access-hash',
      hashedRefreshToken: 'refresh-hash',
      cooldownPeriodInSeconds: 1,
    })

    jest.advanceTimersByTime(1001)

    await expect(repository.getHashedTokens(sessionUuid())).resolves.toBeNull()
  })

  it('returns null for an unknown session', async () => {
    const repository = new InMemorySessionTokensCooldownRepository()

    await expect(repository.getHashedTokens(sessionUuid())).resolves.toBeNull()
  })
})
