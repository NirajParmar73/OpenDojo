// Run after demo:setup and demo:dev. Uses only the dedicated local dummy database.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import postgres from 'postgres'
import { assertDatabaseEnvironment } from '../shared/utils/app-environment'

const configuration = JSON.parse(await readFile('.data/demo/config.json', 'utf8'))
assertDatabaseEnvironment(configuration.databaseUrl, 'demo')
process.env.OPENDOJO_ENV = 'demo'
process.env.OPENDOJO_PUBLIC_DIR = resolve('.data/demo/public')
const database = postgres(configuration.databaseUrl, { max: 1 })
const normalFilename = `/uploads/logos/${randomUUID()}.svg`
const normalFile = resolve('public', `.${normalFilename}`)
let demoFilename: string | undefined
try {
  const [role] = await database`SELECT rolsuper, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname = current_user`
  assert.equal(role!.rolsuper, false)
  assert.equal(role!.rolcreatedb, false)
  assert.equal(role!.rolcreaterole, false)
  console.log('PASS: demo database login has no superuser, database or role administration rights')
  const { saveUploadedFile } = await import('../server/utils/upload')
  const { removeTenantUploads } = await import('../server/utils/tenant-files')
  const { loadPdfImage } = await import('../server/utils/branded-pdf')
  const image = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="#5b21b6"/></svg>')
  await mkdir(resolve('public/uploads/logos'), { recursive: true })
  await writeFile(normalFile, image, { flag: 'wx' })
  const missing = await fetch(`http://127.0.0.1:3100${normalFilename}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(30000) })
  assert.equal(missing.status, 404, 'Demo must never fall back to files in the regular public/uploads directory')
  const saved = await saveUploadedFile({ name: 'file', filename: 'demo.svg', data: image, type: 'image/svg+xml' }, 'logos')
  demoFilename = saved.path
  assert.deepEqual(await readFile(resolve('.data/demo/public', `.${saved.path}`)), image)
  const served = await fetch(`http://127.0.0.1:3100${saved.path}`, { signal: AbortSignal.timeout(15000) })
  assert.equal(served.status, 200)
  assert.deepEqual(Buffer.from(await served.arrayBuffer()), image)
  assert.ok((await loadPdfImage(saved.path))?.length, 'PDFs must load logos from the demo upload directory')
  assert.equal(await removeTenantUploads([saved.path]), 0)
  await assert.rejects(readFile(resolve('.data/demo/public', `.${saved.path}`)), { code: 'ENOENT' })
  console.log('PASS: demo uploads, serving, PDF images and deletion use the isolated directory; regular uploads are never served')
} finally {
  await unlink(normalFile).catch(() => {})
  if (demoFilename) await unlink(resolve('.data/demo/public', `.${demoFilename}`)).catch(() => {})
  await database.end()
}
