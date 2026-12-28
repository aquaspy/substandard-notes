import test from 'ava'
import { promises as fs } from 'fs'
import path from 'path'
import os from 'os'
import { PlaintextBackupsManager } from '../app/javascripts/Main/Backups/PlaintextBackupsManager'
import { FilesManager } from '../app/javascripts/Main/File/FilesManager'

function createManager(root: string): PlaintextBackupsManager {
  const store = {
    get: () => undefined,
  }
  return new PlaintextBackupsManager(
    { store } as never,
    { send: () => undefined } as never,
    new FilesManager(),
    { documentsDir: root, homeDir: root },
  )
}

test('saves a plaintext text backup', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'substandard-notes-backup-'))
  const manager = createManager(root)
  await manager.saveTextBackupData(root, 'Sample Data')

  const files = await fs.readdir(root)
  t.is(files.length, 1)
  t.true(files[0].endsWith('.txt'))
  t.is(await fs.readFile(path.join(root, files[0]), 'utf8'), 'Sample Data')
})

test('writes a note backup and its mapping', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'substandard-notes-note-backup-'))
  const manager = createManager(root)

  await manager.savePlaintextNoteBackup(root, '00000000-0000-0000-0000-000000000001', 'My note', ['tag'], 'Body')
  const mapping = await manager.getPlaintextBackupsMappingFile(root)

  t.true(!!mapping.files['00000000-0000-0000-0000-000000000001'])
  const record = mapping.files['00000000-0000-0000-0000-000000000001'][0]
  t.is(record.tag, 'tag')
  t.is(await fs.readFile(path.join(root, record.path), 'utf8'), 'Body')

  await manager.persistPlaintextBackupsMappingFile(root)
  const onDisk = JSON.parse(await fs.readFile(path.join(root, '.settings', 'info.json'), 'utf8'))
  t.true(!!onDisk.files['00000000-0000-0000-0000-000000000001'])
})
