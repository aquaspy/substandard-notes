import { MapperInterface, Uuid } from '@standardnotes/domain-core'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { DataSource } from 'typeorm'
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
    dataSource = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: [SQLItem],
      synchronize: true,
      prepareDatabase: (database) => {
        database.pragma('synchronous = FULL')
      },
    })
    await dataSource.initialize()
    repository = new SQLItemRepository(dataSource.getRepository(SQLItem), mapper, logger)
  })

  afterAll(async () => {
    await dataSource.destroy()
  })

  it('uses synchronous=FULL for durability', async () => {
    const rows = await dataSource.query('PRAGMA synchronous')

    expect(Number(rows[0].synchronous)).toBe(2)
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

describe('SQLItemRepository on-disk database configuration', () => {
  let dataSource: DataSource
  let temporaryDirectory: string

  beforeAll(async () => {
    temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'substandard-notes-sqlite-'))
    dataSource = new DataSource({
      type: 'better-sqlite3',
      database: path.join(temporaryDirectory, 'items.sqlite'),
      entities: [SQLItem],
      synchronize: true,
      enableWAL: true,
      prepareDatabase: (database) => {
        database.pragma('synchronous = FULL')
      },
    })
    await dataSource.initialize()
  })

  afterAll(async () => {
    await dataSource.destroy()
    fs.rmSync(temporaryDirectory, { recursive: true, force: true })
  })

  it('uses WAL journal mode on disk', async () => {
    const rows = await dataSource.query('PRAGMA journal_mode')

    expect(String(rows[0].journal_mode).toLowerCase()).toBe('wal')
  })

  it('uses synchronous=FULL on disk', async () => {
    const rows = await dataSource.query('PRAGMA synchronous')

    expect(Number(rows[0].synchronous)).toBe(2)
  })
})
