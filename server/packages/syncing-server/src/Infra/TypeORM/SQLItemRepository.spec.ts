import { MapperInterface, Uuid } from '@standardnotes/domain-core'
import { DataSource } from 'typeorm'
import { DriverFactory } from 'typeorm/driver/DriverFactory'
import { DriverUtils } from 'typeorm/driver/DriverUtils'
import { installSqlite3TypeOrmDriver } from '@standardnotes/common'
import { Logger } from 'winston'

import { Item } from '../../Domain/Item/Item'
import { SQLItem } from './SQLItem'
import { SQLItemRepository } from './SQLItemRepository'

const mapper = {
  toDomain: jest.fn(),
  toProjection: jest.fn(),
} as unknown as MapperInterface<Item, SQLItem>

const logger = {
  debug: jest.fn(),
  error: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
} as unknown as Logger

describe('SQLItemRepository transactions', () => {
  let dataSource: DataSource
  let repository: SQLItemRepository

  beforeAll(async () => {
    installSqlite3TypeOrmDriver(DriverFactory.prototype as never, DriverUtils as never)
    dataSource = new DataSource({
      type: 'sqlite',
      database: ':memory:',
      entities: [SQLItem],
      synchronize: true,
    } as never)
    await dataSource.initialize()
    repository = new SQLItemRepository(dataSource.getRepository(SQLItem), mapper, logger)
  })

  afterAll(async () => {
    await dataSource.destroy()
  })


  it('recovers after a failed transaction and keeps nested savepoints working', async () => {
    await expect(
      repository.runInTransaction(async (transactionalRepository) => {
        await (
          transactionalRepository as unknown as { ormRepository: { query: (sql: string) => Promise<unknown> } }
        ).ormRepository.query('SELECT 1')
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')

    const result = await repository.runInTransaction(async (transactionalRepository) => {
      await transactionalRepository.withSavepoint('nested_rollback', async () => {
        throw new Error('inner boom')
      }).catch(() => undefined)

      return 'committed'
    })

    expect(result).toBe('committed')
  })

  it('serializes concurrent transactions on the shared SQLite connection', async () => {
    let activeTransactions = 0
    let maxActiveTransactions = 0
    const order: number[] = []

    const run = (id: number) =>
      repository.runInTransaction(async (transactionalRepository) => {
        activeTransactions += 1
        maxActiveTransactions = Math.max(maxActiveTransactions, activeTransactions)
        order.push(id)
        try {
          await new Promise((resolve) => setTimeout(resolve, 25))
          await transactionalRepository.findByUuid(Uuid.create('00000000-0000-0000-0000-000000000000').getValue())
          return id
        } finally {
          activeTransactions -= 1
        }
      })

    const results = await Promise.all([run(1), run(2), run(3)])

    expect(results).toEqual([1, 2, 3])
    expect(order).toEqual([1, 2, 3])
    expect(maxActiveTransactions).toBe(1)
  })
})
