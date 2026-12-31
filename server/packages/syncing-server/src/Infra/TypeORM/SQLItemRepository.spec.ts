import { ContentType, Dates, MapperInterface, Timestamps, UniqueEntityId, Uuid } from '@standardnotes/domain-core'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { DataSource } from 'typeorm'
import { Logger } from 'winston'

import { Item } from '../../Domain/Item/Item'
import { SQLItem } from './SQLItem'
import { SQLItemRepository } from './SQLItemRepository'
import { SharedVaultAssociation } from '../../Domain/SharedVault/SharedVaultAssociation'
import { KeySystemAssociation } from '../../Domain/KeySystem/KeySystemAssociation'

const mapper = {
  toDomain: jest.fn(),
  toProjection: jest.fn((item: Item) => {
    const sqlItem = new SQLItem()
    sqlItem.uuid = item.id.toString()
    sqlItem.duplicateOf = item.props.duplicateOf ? item.props.duplicateOf.value : null
    sqlItem.itemsKeyId = item.props.itemsKeyId
    sqlItem.content = item.props.content
    sqlItem.contentType = item.props.contentType.value
    sqlItem.contentSize = item.props.contentSize ?? null
    sqlItem.encItemKey = item.props.encItemKey
    sqlItem.authHash = item.props.authHash
    sqlItem.userUuid = item.props.userUuid.value
    sqlItem.deleted = !!item.props.deleted
    sqlItem.createdAt = item.props.dates.createdAt
    sqlItem.updatedAt = item.props.dates.updatedAt
    sqlItem.createdAtTimestamp = item.props.timestamps.createdAt
    sqlItem.updatedAtTimestamp = item.props.timestamps.updatedAt
    sqlItem.updatedWithSession = item.props.updatedWithSession ? item.props.updatedWithSession.value : null
    sqlItem.lastEditedBy = item.props.sharedVaultAssociation
      ? item.props.sharedVaultAssociation.props.lastEditedBy.value
      : null
    sqlItem.sharedVaultUuid = item.props.sharedVaultAssociation
      ? item.props.sharedVaultAssociation.props.sharedVaultUuid.value
      : null
    sqlItem.keySystemIdentifier = item.props.keySystemAssociation
      ? item.props.keySystemAssociation.props.keySystemIdentifier
      : null

    return sqlItem
  }),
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

describe('SQLItemRepository revision inserts', () => {
  let dataSource: DataSource
  let repository: SQLItemRepository

  const userUuid = '00000000-0000-4000-8000-0000000000aa'

  const makeItem = (uuid: string, props: Record<string, unknown> = {}): Item =>
    Item.create(
      {
        duplicateOf: null,
        itemsKeyId: 'items-key-id',
        content: '004:content',
        contentType: ContentType.create(ContentType.TYPES.Note).getValue(),
        encItemKey: 'enc-item-key',
        authHash: 'auth-hash',
        userUuid: Uuid.create(userUuid).getValue(),
        deleted: false,
        updatedWithSession: null,
        dates: Dates.create(new Date(123), new Date(123)).getValue(),
        timestamps: Timestamps.create(123, 123).getValue(),
        ...props,
      } as Parameters<typeof Item.create>[0],
      new UniqueEntityId(uuid),
    ).getValue()

  const countRows = async (table: string): Promise<number> => {
    const rows = await dataSource.query(`SELECT COUNT(*) AS c FROM ${table}`)

    return Number(rows[0].c)
  }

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
    await dataSource.query(
      'CREATE TABLE revisions_revisions (' +
        '"uuid" varchar PRIMARY KEY NOT NULL, "item_uuid" varchar(36) NOT NULL, "user_uuid" varchar(36),' +
        ' "content" text, "content_type" varchar(255), "items_key_id" varchar(255), "enc_item_key" text,' +
        ' "auth_hash" varchar(255), "creation_date" date, "created_at" datetime(6), "updated_at" datetime(6),' +
        ' "edited_by" varchar(36), "shared_vault_uuid" varchar(36), "key_system_identifier" varchar(36))',
    )
    repository = new SQLItemRepository(dataSource.getRepository(SQLItem), mapper, logger)
  })

  afterAll(async () => {
    await dataSource.destroy()
  })

  beforeEach(async () => {
    await dataSource.query('DELETE FROM revisions_revisions')
    await dataSource.query('DELETE FROM items')
  })

  it('inserts a revision snapshot in the same transaction as the item', async () => {
    const item = makeItem('00000000-0000-4000-8000-000000000001')

    await repository.runInTransaction(async (transactionalRepository) => {
      await transactionalRepository.insert(item)
      await transactionalRepository.withSavepoint('revision_insert_0', async () =>
        transactionalRepository.insertRevisionForItem(item),
      )
    })

    expect(await countRows('items')).toBe(1)
    expect(await countRows('revisions_revisions')).toBe(1)

    const rows = await dataSource.query('SELECT * FROM revisions_revisions')
    const row = rows[0]
    expect(row.uuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(row.item_uuid).toBe(item.id.toString())
    expect(row.user_uuid).toBe(userUuid)
    expect(row.content).toBe('004:content')
    expect(row.content_type).toBe('Note')
    expect(row.items_key_id).toBe('items-key-id')
    expect(row.enc_item_key).toBe('enc-item-key')
    expect(row.auth_hash).toBe('auth-hash')
    expect(row.edited_by).toBeNull()
    expect(row.shared_vault_uuid).toBeNull()
    expect(row.key_system_identifier).toBeNull()
    expect(row.created_at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}$/)
    expect(row.updated_at).toBe(row.created_at)
    expect(row.creation_date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('maps shared vault and key system associations onto the revision', async () => {
    const sharedVaultUuid = '00000000-0000-4000-8000-0000000000bb'
    const item = makeItem('00000000-0000-4000-8000-000000000002', {
      sharedVaultAssociation: SharedVaultAssociation.create({
        sharedVaultUuid: Uuid.create(sharedVaultUuid).getValue(),
        lastEditedBy: Uuid.create(userUuid).getValue(),
      }).getValue(),
      keySystemAssociation: KeySystemAssociation.create('key-system-1').getValue(),
    })

    await repository.runInTransaction(async (transactionalRepository) => {
      await transactionalRepository.insert(item)
      await transactionalRepository.insertRevisionForItem(item)
    })

    const rows = await dataSource.query('SELECT * FROM revisions_revisions')
    expect(rows[0].shared_vault_uuid).toBe(sharedVaultUuid)
    expect(rows[0].edited_by).toBe(userUuid)
    expect(rows[0].key_system_identifier).toBe('key-system-1')
  })

  it('rolls back only the revision when its savepoint fails, keeping the item', async () => {
    const item = makeItem('00000000-0000-4000-8000-000000000003')

    await repository.runInTransaction(async (transactionalRepository) => {
      await transactionalRepository.insert(item)
      await transactionalRepository
        .withSavepoint('revision_insert_0', async () => {
          await transactionalRepository.insertRevisionForItem(item)
          throw new Error('boom')
        })
        .catch(() => undefined)
    })

    expect(await countRows('items')).toBe(1)
    expect(await countRows('revisions_revisions')).toBe(0)
  })

  it('rolls back item and revision together when the outer transaction fails', async () => {
    const item = makeItem('00000000-0000-4000-8000-000000000004')

    await expect(
      repository.runInTransaction(async (transactionalRepository) => {
        await transactionalRepository.insert(item)
        await transactionalRepository.insertRevisionForItem(item)
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')

    expect(await countRows('items')).toBe(0)
    expect(await countRows('revisions_revisions')).toBe(0)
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
