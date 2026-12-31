// Run using package scripts. Never load the application's .env into a demo process.
import { randomBytes } from 'node:crypto'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { parseEnv } from 'node:util'
import { spawn } from 'node:child_process'
import postgres from 'postgres'
import { drizzle } from 'drizzle-orm/postgres-js'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import { assertDatabaseEnvironment, demoProcessEnvironment } from '../shared/utils/app-environment'

const command = process.argv[2]
if (!['setup', 'dev', 'seed'].includes(command || '')) throw new Error('Use demo:setup, demo:dev or demo:seed.')
const configurationFile = resolve('.data/demo/config.json')
type DemoConfiguration = { databaseUrl: string, sessionPassword: string }
async function readConfiguration(): Promise<DemoConfiguration> {
  try { return JSON.parse(await readFile(configurationFile, 'utf8')) }
  catch { throw new Error('Run pnpm demo:setup first to create the isolated local demo.') }
}
function child(environment: NodeJS.ProcessEnv, executable: string, args: string[]) {
  return new Promise<void>((complete, reject) => {
    const task = spawn(executable, args, { env: environment, stdio: 'inherit', windowsHide: true })
    task.once('error', reject)
    task.once('exit', code => code === 0 ? complete() : reject(new Error(`Demo command exited with code ${code}`)))
  })
}
async function seed(configuration: DemoConfiguration) {
  const environment = demoProcessEnvironment(process.env, configuration.databaseUrl, configuration.sessionPassword, resolve('.data/demo/public'))
  await child(environment, 'bun', ['--no-env-file', 'run', 'server/scripts/seed-demo.ts'])
}
if (command === 'setup') {
  let local: Record<string, string> = {}
  try { local = parseEnv(await readFile('.env', 'utf8')) } catch { /* An explicit local admin connection is also supported. */ }
  const source = process.env.DEMO_ADMIN_DATABASE_URL || local.DATABASE_URL
  if (!source) throw new Error('Set DEMO_ADMIN_DATABASE_URL to a local PostgreSQL administrator connection, or configure a local DATABASE_URL in .env.')
  const adminUrl = new URL(source)
  if (!['localhost', '127.0.0.1', '[::1]'].includes(adminUrl.hostname)) throw new Error('Demo setup refuses remote PostgreSQL servers. Set DEMO_ADMIN_DATABASE_URL to a local PostgreSQL server.')
  adminUrl.pathname = '/postgres'
  const admin = postgres(adminUrl.toString(), { max: 1, onnotice: () => {} })
  try {
    const databases = await admin`SELECT pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname = 'opendojo_demo'`
    const roles = await admin`SELECT rolname FROM pg_roles WHERE rolname = 'opendojo_demo'`
    let configuration: DemoConfiguration
    try { configuration = JSON.parse(await readFile(configurationFile, 'utf8')) }
    catch {
      if (databases.length || roles.length) throw new Error('An opendojo_demo database/login already exists without this setup configuration. Refusing to take over existing data.')
      const password = randomBytes(32).toString('hex')
      const url = new URL(adminUrl)
      url.username = 'opendojo_demo'; url.password = password; url.pathname = '/opendojo_demo'
      configuration = { databaseUrl: url.toString(), sessionPassword: randomBytes(48).toString('hex') }
      await mkdir(resolve('.data/demo/public/uploads'), { recursive: true })
      await writeFile(configurationFile, JSON.stringify(configuration, null, 2), { mode: 0o600, flag: 'wx' })
    }
    const url = assertDatabaseEnvironment(configuration.databaseUrl, 'demo')
    if (url.host !== adminUrl.host) throw new Error('The saved demo configuration belongs to a different local PostgreSQL server.')
    if (databases.length && databases[0]!.owner !== 'opendojo_demo') throw new Error('Refusing to use a demo database owned by another login.')
    // Password is generated hex, never an interpolated user-supplied SQL value.
    const password = decodeURIComponent(url.password)
    if (!/^[a-f0-9]{64}$/.test(password)) throw new Error('Invalid demo database password configuration.')
    if (!roles.length) await admin.unsafe(`CREATE ROLE opendojo_demo LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT`)
    if (!databases.length) await admin.unsafe('CREATE DATABASE opendojo_demo OWNER opendojo_demo')
    const connection = postgres(url.toString(), { max: 1, onnotice: () => {} })
    try { await migrate(drizzle(connection), { migrationsFolder: 'server/database/drizzle-postgres' }) } finally { await connection.end() }
    await seed(configuration)
    console.log('Local demo is ready. Run pnpm demo:dev, then open http://localhost:3100/auth/login')
  } finally { await admin.end() }
} else {
  const configuration = await readConfiguration()
  assertDatabaseEnvironment(configuration.databaseUrl, 'demo')
  if (command === 'seed') await seed(configuration)
  else {
    console.log('Starting isolated LOCAL DEMO at http://localhost:3100 — live data is not used.')
    const environment = demoProcessEnvironment(process.env, configuration.databaseUrl, configuration.sessionPassword, resolve('.data/demo/public'))
    const normalUploads = resolve('public/uploads')
    await cp(resolve('public'), resolve('.data/demo/public'), { recursive: true, filter: filename => filename !== normalUploads && !filename.startsWith(normalUploads + sep) })
    await writeFile(resolve('.data/demo/empty.env'), '# Deliberately empty: demo settings are supplied by the launcher.\n')
    await child(environment, 'node', ['node_modules/nuxt/bin/nuxt.mjs', 'dev', '--no-fork', '--dotenv', '.data/demo/empty.env', '--host', '127.0.0.1', '--port', '3100'])
  }
}
