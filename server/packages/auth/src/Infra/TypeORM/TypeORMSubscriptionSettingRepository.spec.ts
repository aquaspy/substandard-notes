import { Uuid } from '@standardnotes/domain-core'
import { DataSource } from 'typeorm'

import { SubscriptionSettingPersistenceMapper } from '../../Mapping/Persistence/SubscriptionSettingPersistenceMapper'
import { TypeORMSubscriptionSetting } from './TypeORMSubscriptionSetting'
import { TypeORMSubscriptionSettingRepository } from './TypeORMSubscriptionSettingRepository'

describe('TypeORMSubscriptionSettingRepository', () => {
  let dataSource: DataSource
  let repository: TypeORMSubscriptionSettingRepository

  const userSubscriptionUuid = Uuid.create('a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11').getValue()

  beforeAll(async () => {
    dataSource = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: [TypeORMSubscriptionSetting],
      synchronize: true,
    })
    await dataSource.initialize()
    repository = new TypeORMSubscriptionSettingRepository(
      dataSource.getRepository(TypeORMSubscriptionSetting),
      new SubscriptionSettingPersistenceMapper(),
    )
  })

  afterAll(async () => {
    await dataSource.destroy()
  })

  it('inserts then increments the counter on a better-sqlite3 DataSource', async () => {
    await repository.incrementCounterValueForNameAndUserSubscriptionUuid(
      'FILE_UPLOAD_BYTES_USED',
      userSubscriptionUuid,
      100,
      1700000000000,
    )

    let setting = await repository.findLastByNameAndUserSubscriptionUuid(
      'FILE_UPLOAD_BYTES_USED',
      userSubscriptionUuid,
    )
    expect(setting).not.toBeNull()
    expect(Number(setting?.props.value)).toBe(100)
    expect(setting?.props.timestamps.createdAt).toBe(1700000000000)
    expect(setting?.props.timestamps.updatedAt).toBe(1700000000000)

    await repository.incrementCounterValueForNameAndUserSubscriptionUuid(
      'FILE_UPLOAD_BYTES_USED',
      userSubscriptionUuid,
      250,
      1700000001000,
    )

    setting = await repository.findLastByNameAndUserSubscriptionUuid(
      'FILE_UPLOAD_BYTES_USED',
      userSubscriptionUuid,
    )
    expect(Number(setting?.props.value)).toBe(350)
    expect(setting?.props.timestamps.createdAt).toBe(1700000000000)
    expect(setting?.props.timestamps.updatedAt).toBe(1700000001000)

    const all = await repository.findAllBySubscriptionUuid(userSubscriptionUuid)
    expect(all).toHaveLength(1)
  })

  it('clamps the counter at zero', async () => {
    await repository.incrementCounterValueForNameAndUserSubscriptionUuid(
      'FILE_UPLOAD_BYTES_USED',
      userSubscriptionUuid,
      -9999,
      1700000002000,
    )

    const setting = await repository.findLastByNameAndUserSubscriptionUuid(
      'FILE_UPLOAD_BYTES_USED',
      userSubscriptionUuid,
    )
    expect(Number(setting?.props.value)).toBe(0)
  })
})
