#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { APP_ROOT, launchBrowser, openGoldenPage, startStaticServer } from './browser.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SERVER_SCRIPT = path.join(HERE, 'start-home-server.sh')
const SERVER_URL = 'http://localhost:3123'

function startHomeServer() {
  const child = spawn('bash', [SERVER_SCRIPT], {
    cwd: APP_ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, HOME_SERVER_PORT: '3123' },
  })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk) => (stdout += chunk.toString()))
  child.stderr.on('data', (chunk) => (stderr += chunk.toString()))

  const ready = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(`timed out waiting for home-server\nstdout:\n${stdout}\nstderr:\n${stderr}`))
    }, 30_000)
    const poll = setInterval(() => {
      const line = stdout
        .split('\n')
        .find((candidate) => candidate.startsWith('HOME_SERVER_READY '))
      if (line) {
        clearTimeout(timeout)
        clearInterval(poll)
        const fields = Object.fromEntries(
          line
            .slice('HOME_SERVER_READY '.length)
            .trim()
            .split(/\s+/)
            .map((part) => {
              const index = part.indexOf('=')
              return [part.slice(0, index), part.slice(index + 1)]
            }),
        )
        resolve(fields)
      }
    }, 100)
    child.once('exit', (code) => {
      clearTimeout(timeout)
      clearInterval(poll)
      reject(new Error(`home-server exited with code ${code}\nstdout:\n${stdout}\nstderr:\n${stderr}`))
    })
  })

  const stop = async () => {
    if (child.exitCode === null) {
      child.kill('SIGTERM')
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          child.kill('SIGKILL')
          resolve()
        }, 5_000)
        child.once('exit', () => {
          clearTimeout(timer)
          resolve()
        })
      })
    }
  }

  return { ready, stop }
}

function assertNoErrors(result, label) {
  if (result.failures.length > 0) {
    throw new Error(`${label} failed:\n- ${result.failures.join('\n- ')}`)
  }
}

const server = startHomeServer()
let staticServer
let browser

try {
  const serverInfo = await server.ready
  const dbPath = serverInfo.db

  staticServer = await startStaticServer()
  browser = await launchBrowser()
  const { page, errors, externalRequests, context } = await openGoldenPage(
    browser,
    staticServer.origin,
    [SERVER_URL],
  )

  const step = async (name, fn, arg) => {
    const startedAt = Date.now()
    const result = await page.evaluate(fn, arg)
    if (result?.failures?.length) {
      assertNoErrors(result, `${name}: ${JSON.stringify(result.failures)}`)
    }
    console.log(`ok ${name} (${Date.now() - startedAt}ms)`)
    return result
  }

  await step(
    'A registers, creates note + tag and syncs',
    async ({ email, password, host }) => {
      const Factory = await import('/packages/snjs/mocha/lib/factory.js')
      localStorage.clear()
      const create = async (identifier, ctxEmail, ctxPassword) => {
        const appContext = await Factory.createAppContext({
          identifier,
          crypto: new SNWebCrypto(),
          email: ctxEmail,
          password: ctxPassword,
          host,
        })
        await appContext.launch()
        return appContext
      }
      const contextA = await create('AppA', email, password)
      contextA.disableIntegrityAutoHeal()
      const application = contextA.application
      await contextA.register()

      const notePayload = Factory.createNotePayload('sync-main', 'initial body')
      const note = await application.mutator.emitItemFromPayload(notePayload, PayloadEmitSource.LocalChanged)
      await application.mutator.setItemDirty(note)

      const tag = await Factory.createMappedTag(application, { title: 'sync-tag' })
      await application.mutator.setItemDirty(tag)
      await application.mutator.changeItem(tag, (mutator) => {
        mutator.e2ePendingRefactor_addItemAsRelationship(note)
      })

      await application.sync.sync({ checkIntegrity: true, awaitAll: true })
      const failures = []
      if (contextA.noteCount !== 1) failures.push(`A noteCount ${contextA.noteCount}`)
      if (application.items.getDisplayableTags().length !== 1) failures.push('A tag missing')
      if (!application.items.findItem(note.uuid)) failures.push('A note missing')
      window.__goldenSync = {
        Factory,
        email,
        password,
        host,
        contextA,
        noteUuid: note.uuid,
        tagUuid: tag.uuid,
      }
      return { failures }
    },
    { email: `golden-sync-${Date.now()}@example.invalid`, password: 'golden-sync-password-004', host: SERVER_URL },
  )

  await step('B signs in and sees the note and tag', async () => {
    const { Factory, email, password, host, contextA, noteUuid, tagUuid } = window.__goldenSync
    const contextB = await Factory.createAppContext({
      identifier: 'AppB',
      crypto: new SNWebCrypto(),
      email,
      password,
      host,
    })
    await contextB.launch()
    contextB.disableIntegrityAutoHeal()
    await contextB.signIn()
    await contextB.sync()
    window.__goldenSync.contextB = contextB
    const failures = []
    const application = contextB.application
    const note = application.items.findItem(noteUuid)
    const tag = application.items.findItem(tagUuid)
    if (!note) failures.push('B note missing')
    if (!tag) failures.push('B tag missing')
    if (note?.content.title !== 'sync-main') failures.push(`B note title ${note?.content.title}`)
    if (note?.content.text !== 'initial body') failures.push(`B note text ${note?.content.text}`)
    if (tag?.title !== 'sync-tag') failures.push(`B tag title ${tag?.title}`)
    if (tag?.content.references?.[0]?.uuid !== noteUuid) failures.push('B tag reference missing')
    if (contextA.application.items.findItem(noteUuid)?.content.title !== 'sync-main') failures.push('A baseline changed')
    return { failures }
  })

  await step('B edits, A converges', async () => {
    const { contextA, contextB, noteUuid } = window.__goldenSync
    const noteB = contextB.application.items.findItem(noteUuid)
    await contextB.application.mutator.changeNote(noteB, (mutator) => {
      mutator.title = 'sync-main-b-edit'
      mutator.text = 'body edited by B'
    })
    await contextB.sync()
    await contextA.sync()
    const failures = []
    const noteA = contextA.application.items.findItem(noteUuid)
    if (noteA?.content.title !== 'sync-main-b-edit') failures.push(`A title ${noteA?.content.title}`)
    if (noteA?.content.text !== 'body edited by B') failures.push(`A text ${noteA?.content.text}`)
    return { failures }
  })

  await context.setOffline(true)
  await step('B edits while offline', async () => {
    const { contextB, noteUuid } = window.__goldenSync
    const noteB = contextB.application.items.findItem(noteUuid)
    await contextB.application.mutator.changeNote(noteB, (mutator) => {
      mutator.title = 'sync-main-b-offline'
      mutator.text = 'offline edit by B'
    })
    const failures = []
    if (!contextB.application.items.findItem(noteUuid)?.dirty) failures.push('B note not dirty after offline edit')
    return { failures }
  })
  await context.setOffline(false)

  await step('B reconnects and A converges on offline edit', async () => {
    const { contextA, contextB, noteUuid } = window.__goldenSync
    await contextB.sync()
    await contextA.sync()
    const failures = []
    const noteA = contextA.application.items.findItem(noteUuid)
    if (noteA?.content.title !== 'sync-main-b-offline') failures.push(`A title ${noteA?.content.title}`)
    if (noteA?.content.text !== 'offline edit by B') failures.push(`A text ${noteA?.content.text}`)
    return { failures }
  })

  await step('concurrent edits converge with a conflict copy', async () => {
    const { contextA, contextB, noteUuid } = window.__goldenSync
    const noteA = contextA.application.items.findItem(noteUuid)
    const noteB = contextB.application.items.findItem(noteUuid)
    await contextA.application.mutator.changeNote(noteA, (mutator) => {
      mutator.title = 'conflict-A'
      mutator.text = 'A side'
    })
    await contextB.application.mutator.changeNote(noteB, (mutator) => {
      mutator.title = 'conflict-B'
      mutator.text = 'B side'
    })
    await contextA.sync()
    await contextB.sync()
    await contextA.sync()
    await contextB.sync()
    const failures = []
    const notesA = contextA.application.items.getDisplayableNotes()
    const notesB = contextB.application.items.getDisplayableNotes()
    const titlesA = notesA.map((note) => note.title).sort()
    const titlesB = notesB.map((note) => note.title).sort()
    if (titlesA.length !== 2) failures.push(`A notes ${JSON.stringify(titlesA)}`)
    if (titlesB.length !== 2) failures.push(`B notes ${JSON.stringify(titlesB)}`)
    if (!titlesA.includes('conflict-A') || !titlesA.includes('conflict-B')) failures.push(`A titles ${JSON.stringify(titlesA)}`)
    if (!titlesB.includes('conflict-A') || !titlesB.includes('conflict-B')) failures.push(`B titles ${JSON.stringify(titlesB)}`)
    if (!notesA.some((note) => note.content.conflict_of)) failures.push('A has no conflict_of copy')
    if (!notesB.some((note) => note.content.conflict_of)) failures.push('B has no conflict_of copy')
    window.__goldenSync.finalNoteUuid = noteUuid
    return { failures }
  })

  await step('A deletes a note and B sees it disappear', async () => {
    const { Factory, contextA, contextB } = window.__goldenSync
    const payload = Factory.createNotePayload('delete-target', 'to be deleted')
    const deleteNote = await contextA.application.mutator.emitItemFromPayload(
      payload,
      PayloadEmitSource.LocalChanged,
    )
    await contextA.application.mutator.setItemDirty(deleteNote)
    const deleteUuid = deleteNote.uuid
    await contextA.sync()
    await contextB.sync()
    const failures = []
    if (!contextB.application.items.findItem(deleteUuid)) failures.push('B did not receive delete-target')
    await contextA.deleteItemAndSync(contextA.application.items.findItem(deleteUuid))
    await contextB.sync()
    if (contextB.application.items.findItem(deleteUuid)) failures.push('B still has delete-target')
    if (contextB.application.items.getDisplayableNotes().some((note) => note.title === 'delete-target')) {
      failures.push('B still lists delete-target')
    }
    return { failures }
  })

  await step('new client C signs in from zero and receives final state', async () => {
    const { Factory, email, password, host, contextA, noteUuid } = window.__goldenSync
    const contextC = await Factory.createAppContext({
      identifier: 'AppC',
      crypto: new SNWebCrypto(),
      email,
      password,
      host,
    })
    await contextC.launch()
    contextC.disableIntegrityAutoHeal()
    await contextC.signIn()
    await contextC.sync()
    const failures = []
    const notesC = contextC.application.items.getDisplayableNotes()
    const titlesC = notesC.map((note) => note.title).sort()
    const titlesA = contextA.application.items.getDisplayableNotes().map((note) => note.title).sort()
    if (JSON.stringify(titlesC) !== JSON.stringify(titlesA)) {
      failures.push(`C titles ${JSON.stringify(titlesC)} !== A ${JSON.stringify(titlesA)}`)
    }
    const tagC = contextC.application.items.getDisplayableTags().find((tag) => tag.title === 'sync-tag')
    if (!tagC) failures.push('C tag missing')
    if (tagC && !notesC.some((note) => note.uuid === tagC.content.references?.[0]?.uuid)) {
      failures.push('C tag reference missing')
    }
    for (const [label, ctx] of [
      ['A', contextA],
      ['B', window.__goldenSync.contextB],
      ['C', contextC],
    ]) {
      const errored = ctx.application.items.items.filter((item) => item.errorDecrypting)
      if (errored.length > 0) failures.push(`${label} has ${errored.length} errorDecrypting items`)
    }
    window.__goldenSync.contextC = contextC
    window.__goldenSync.finalNoteUuid = noteUuid
    return { failures }
  })

  if (externalRequests.length > 0) {
    throw new Error(`external requests attempted: ${externalRequests.join(', ')}`)
  }
  if (errors.length > 0) {
    throw new Error(`browser errors: ${errors.join('; ')}`)
  }

  const rows = JSON.parse(
    execFileSync(
      'sqlite3',
      ['-json', dbPath, 'SELECT uuid, content_type, content, enc_item_key, deleted FROM items;'],
      { encoding: 'utf8' },
    ),
  )
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error('server database has no items')
  }
  const activeRows = rows.filter((row) => !row.deleted)
  if (activeRows.length === 0) {
    throw new Error('server database has no active items')
  }
  for (const row of activeRows) {
    if (typeof row.content !== 'string' || !row.content.startsWith('004:')) {
      throw new Error(`server item ${row.uuid} (${row.content_type}) content is not 004`)
    }
    if (typeof row.enc_item_key !== 'string' || !row.enc_item_key.startsWith('004:')) {
      throw new Error(`server item ${row.uuid} (${row.content_type}) enc_item_key is not 004`)
    }
  }
  for (const row of rows.filter((entry) => entry.deleted)) {
    if (row.content != null && !String(row.content).startsWith('004:')) {
      throw new Error(`deleted server item ${row.uuid} content is not 004`)
    }
  }
  console.log(`ok server SQLite has ${activeRows.length} active items (${rows.length} rows), all active payloads 004`)

  await page.evaluate(async () => {
    for (const key of ['contextA', 'contextB', 'contextC']) {
      const ctx = window.__goldenSync?.[key]
      if (ctx) await ctx.deinit()
    }
    localStorage.clear()
  })
  await context.close()

  console.log('GOLDEN SYNC OK')
} catch (error) {
  console.error(`GOLDEN SYNC FAILED: ${error.stack || error.message}`)
  process.exitCode = 1
} finally {
  if (browser) await browser.close()
  if (staticServer) await staticServer.close()
  await server.stop()
}
