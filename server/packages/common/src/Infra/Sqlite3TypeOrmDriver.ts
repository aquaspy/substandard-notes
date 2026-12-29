import * as fs from 'fs'
import * as path from 'path'
import { DataSource } from 'typeorm'
import { AbstractSqliteDriver } from 'typeorm/driver/sqlite-abstract/AbstractSqliteDriver'
import { AbstractSqliteQueryRunner } from 'typeorm/driver/sqlite-abstract/AbstractSqliteQueryRunner'
import { DriverFactory } from 'typeorm/driver/DriverFactory'
import type { BaseDataSourceOptions } from 'typeorm/data-source/BaseDataSourceOptions'
import { Broadcaster } from 'typeorm/subscriber/Broadcaster'
import { BroadcasterResult } from 'typeorm/subscriber/BroadcasterResult'
import { QueryResult } from 'typeorm/query-runner/QueryResult'
import { QueryFailedError } from 'typeorm/error/QueryFailedError'
import { QueryRunnerAlreadyReleasedError } from 'typeorm/error/QueryRunnerAlreadyReleasedError'
import { ConnectionIsNotSetError } from 'typeorm/error/ConnectionIsNotSetError'
import { DriverPackageNotInstalledError } from 'typeorm/error/DriverPackageNotInstalledError'
import type { ColumnMetadata } from 'typeorm/metadata/ColumnMetadata'
import { filepathToName, isAbsolute } from 'typeorm/util/PathUtils'
import type { QueryRunner } from 'typeorm/query-runner/QueryRunner'
import type { ReplicationMode } from 'typeorm/driver/types/ReplicationMode'
import type { Driver } from 'typeorm/driver/Driver'

export interface Sqlite3DataSourceOptions extends Omit<BaseDataSourceOptions, 'type'> {
  readonly type: 'sqlite'
  readonly database: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly driver?: any
  readonly key?: string
  readonly busyErrorRetry?: number
  readonly enableWAL?: boolean
  readonly flags?: number
  readonly busyTimeout?: number
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sqlite3Database = any

class Sqlite3QueryRunner extends AbstractSqliteQueryRunner {
  override driver: Sqlite3TypeOrmDriver

  constructor(driver: Sqlite3TypeOrmDriver) {
    super()
    this.driver = driver
    this.dataSource = driver.dataSource
    this.broadcaster = new Broadcaster(this)
  }

  override async beforeMigration(): Promise<void> {
    await this.query('PRAGMA foreign_keys = OFF')
  }

  override async afterMigration(): Promise<void> {
    await this.query('PRAGMA foreign_keys = ON')
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override async query(query: string, parameters: any[] | object = [], useStructuredResult = false): Promise<any> {
    if (this.isReleased) {
      throw new QueryRunnerAlreadyReleasedError()
    }

    const dataSource = this.driver.dataSource
    const options = this.driver.getSqliteOptions()
    const maxQueryExecutionTime = (dataSource.options as { maxQueryExecutionTime?: number }).maxQueryExecutionTime

    if (!dataSource.isInitialized) {
      throw new ConnectionIsNotSetError('sqlite')
    }

    const databaseConnection = (await this.connect()) as Sqlite3Database
    const normalizedParameters = Array.isArray(parameters) ? parameters : []
    dataSource.logger.logQuery(query, parameters, this)
    await this.broadcaster.broadcast('BeforeQuery', query, parameters)
    const broadcasterResult = new BroadcasterResult()
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this
    const queryStartTime = Date.now()
    const isInsertQuery = query.startsWith('INSERT ')
    const isDeleteQuery = query.startsWith('DELETE ')
    const isUpdateQuery = query.startsWith('UPDATE ')

    const executeQuery = (): Promise<QueryResult> =>
      new Promise((ok, fail) => {
        const handler = function (this: { lastID?: number; changes?: number }, err: Error | null, rows?: unknown) {
          if (
            err &&
            err.toString().indexOf('SQLITE_BUSY:') !== -1 &&
            typeof options.busyErrorRetry === 'number' &&
            options.busyErrorRetry > 0
          ) {
            setTimeout(() => {
              executeQuery().then(ok, fail)
            }, options.busyErrorRetry)
            return
          }

          const queryEndTime = Date.now()
          const queryExecutionTime = queryEndTime - queryStartTime
          if (maxQueryExecutionTime && queryExecutionTime > maxQueryExecutionTime) {
            dataSource.logger.logQuerySlow(queryExecutionTime, query, parameters, self)
          }

          if (err) {
            dataSource.logger.logQueryError(err, query, parameters, self)
            self.broadcaster.broadcastAfterQueryEvent(
              broadcasterResult,
              query,
              normalizedParameters,
              false,
              undefined,
              undefined,
              err,
            )
            fail(new QueryFailedError(query, normalizedParameters, err))
            return
          }

          const result = new QueryResult()
          result.raw = isInsertQuery ? this.lastID : rows
          self.broadcaster.broadcastAfterQueryEvent(
            broadcasterResult,
            query,
            normalizedParameters,
            true,
            queryExecutionTime,
            result.raw,
            undefined,
          )
          if (Array.isArray(rows)) {
            result.records = rows
          }
          result.affected = this.changes
          ok(result)
        }

        try {
          if (isInsertQuery || isDeleteQuery || isUpdateQuery) {
            databaseConnection.run(query, parameters, handler)
          } else {
            databaseConnection.all(query, parameters, handler)
          }
        } catch (err) {
          fail(err)
        }
      })

    try {
      const result = await executeQuery()
      if (useStructuredResult) {
        return result
      }
      return result.raw
    } finally {
      await broadcasterResult.wait()
    }
  }
}

class Sqlite3TypeOrmDriver extends AbstractSqliteDriver {
  constructor(dataSource: DataSource) {
    super(dataSource)
    this.database = this.getSqliteOptions().database
    this.loadDependencies()
  }

  getSqliteOptions(): Sqlite3DataSourceOptions {
    return this.options as unknown as Sqlite3DataSourceOptions
  }

  override async disconnect(): Promise<void> {
    return new Promise((ok, fail) => {
      this.queryRunner = undefined
      this.databaseConnection.close((err: Error | undefined) => (err ? fail(err) : ok()))
    })
  }

  override createQueryRunner(_mode: ReplicationMode): QueryRunner {
    if (!this.queryRunner) {
      this.queryRunner = new Sqlite3QueryRunner(this)
    }
    return this.queryRunner
  }

  override normalizeType(column: ColumnMetadata): string {
    const columnType: unknown = column.type
    if (
      columnType === Buffer ||
      (typeof columnType === 'function' && columnType.prototype instanceof Uint8Array)
    ) {
      return 'blob'
    }
    return super.normalizeType(column)
  }

  override async afterConnect(): Promise<void> {
    return this.attachDatabases()
  }

  override buildTableName(tableName: string, _schema: string, database?: string): string {
    const options = this.getSqliteOptions()
    if (!database) {
      return tableName
    }
    if (this.getAttachedDatabaseHandleByRelativePath(database)) {
      return `${this.getAttachedDatabaseHandleByRelativePath(database)}.${tableName}`
    }
    if (database === options.database) {
      return tableName
    }

    const identifierHash = filepathToName(database)
    const absFilepath = isAbsolute(database) ? database : path.join(this.getMainDatabasePath(), database)
    this.attachedDatabases[database] = {
      attachFilepathAbsolute: absFilepath,
      attachFilepathRelative: database,
      attachHandle: identifierHash,
    }

    return `${identifierHash}.${tableName}`
  }

  override async createDatabaseConnection(): Promise<Sqlite3Database> {
    const options = this.getSqliteOptions()
    if (options.database !== ':memory:') {
      await this.createDatabaseDirectory(path.dirname(options.database))
    }

    const databaseConnection = await new Promise<Sqlite3Database>((ok, fail) => {
      const callback = (err: Error | null) => {
        if (err) {
          fail(err)
        } else {
          ok(connection)
        }
      }
      const connection =
        options.flags === undefined
          ? new this.sqlite.Database(options.database, callback)
          : new this.sqlite.Database(options.database, options.flags, callback)
    })

    const run = (line: string) =>
      new Promise<void>((ok, fail) => {
        databaseConnection.run(line, (err: Error | null) => (err ? fail(err) : ok()))
      })

    if (options.key) {
      await run(`PRAGMA key = ${JSON.stringify(options.key)}`)
    }
    if (options.enableWAL) {
      await run('PRAGMA journal_mode = WAL')
    }
    if (options.busyTimeout && typeof options.busyTimeout === 'number' && options.busyTimeout > 0) {
      await run(`PRAGMA busy_timeout = ${options.busyTimeout}`)
    }
    await run('PRAGMA foreign_keys = ON')

    return databaseConnection
  }

  override loadDependencies(): void {
    const options = this.getSqliteOptions()
    try {
      const sqlite =
        options.driver ??
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        require('sqlite3')
      this.sqlite = typeof sqlite.verbose === 'function' ? sqlite.verbose() : sqlite
    } catch {
      throw new DriverPackageNotInstalledError('SQLite', 'sqlite3')
    }
  }

  async createDatabaseDirectory(fullPath: string): Promise<void> {
    await fs.promises.mkdir(path.dirname(fullPath), { recursive: true })
  }

  async attachDatabases(): Promise<void> {
    for (const { attachHandle, attachFilepathAbsolute } of Object.values(this.attachedDatabases)) {
      await this.createDatabaseDirectory(attachFilepathAbsolute)
      await this.dataSource.query(`ATTACH "${attachFilepathAbsolute}" AS "${attachHandle}"`)
    }
  }

  getMainDatabasePath(): string {
    const options = this.getSqliteOptions()
    const baseDirectory = (this.dataSource.options as unknown as { baseDirectory?: string }).baseDirectory
    return path.dirname(
      isAbsolute(options.database) ? options.database : path.join(baseDirectory ?? process.cwd(), options.database),
    )
  }
}

type DriverFactoryPrototype = {
  create(dataSource: DataSource): Driver
}

type DriverUtilsStatic = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  isSQLiteFamily(driver: any): boolean
}

const patchedFactories = new WeakSet<object>()
const patchedDriverUtils = new WeakSet<object>()

export function installSqlite3TypeOrmDriver(
  factoryPrototype: DriverFactoryPrototype = DriverFactory.prototype,
  driverUtils?: DriverUtilsStatic,
): void {
  if (!patchedFactories.has(factoryPrototype)) {
    const originalCreate = factoryPrototype.create
    factoryPrototype.create = function (this: DriverFactory, dataSource: DataSource): Driver {
      if ((dataSource.options as { type?: string }).type === 'sqlite') {
        return new Sqlite3TypeOrmDriver(dataSource)
      }
      return originalCreate.call(this, dataSource)
    }
    patchedFactories.add(factoryPrototype)
  }

  if (driverUtils && !patchedDriverUtils.has(driverUtils)) {
    const originalIsSQLiteFamily = driverUtils.isSQLiteFamily
    driverUtils.isSQLiteFamily = function (this: DriverUtilsStatic, driver: unknown): boolean {
      if ((driver as { options?: { type?: string } }).options?.type === 'sqlite') {
        return true
      }
      return originalIsSQLiteFamily.call(this, driver)
    }
    patchedDriverUtils.add(driverUtils)
  }
}
