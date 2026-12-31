import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

const source = ts.transpileModule(await readFile('shared/utils/app-environment.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
const { assertDatabaseEnvironment, demoProcessEnvironment } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`)
const demoUrl = 'postgresql://opendojo_demo:example@localhost:5432/opendojo_demo'

test('demo connections require a dedicated database and login on loopback', () => {
  assert.equal(assertDatabaseEnvironment(demoUrl, 'demo').pathname, '/opendojo_demo')
  for (const url of [demoUrl.replace('localhost', 'db.example.com'), demoUrl.replace('/opendojo_demo', '/opendojo_live'), demoUrl.replace('opendojo_demo:', 'postgres:'), demoUrl.replace('localhost', 'localhost.example.com')]) {
    assert.throws(() => assertDatabaseEnvironment(url, 'demo'), /Demo mode requires/)
  }
})

test('normal development and production reject demo database credentials', () => {
  for (const mode of ['', 'development', 'production']) assert.throws(() => assertDatabaseEnvironment(demoUrl, mode), /only be opened in demo mode/)
  assert.equal(assertDatabaseEnvironment('postgresql://app:example@db.example.com/opendojo_live', 'production').hostname, 'db.example.com')
})

test('starting a normal development server cannot silently use a remote live database', () => {
  assert.throws(() => assertDatabaseEnvironment('postgresql://app:example@live.example.com/opendojo', '', 'development'), /refuses remote databases/)
  assert.doesNotThrow(() => assertDatabaseEnvironment('postgresql://app:example@live.example.com/opendojo', 'production', 'production'))
})

test('the demo child process does not inherit live services, routing or sessions', () => {
  const original = { PATH: '/bin', DATABASE_URL: 'postgresql://live:secret@db.example.com/live', NUXT_RAZORPAY_KEY_ID: 'rzp_live_example', NUXT_RAZORPAY_KEY_SECRET: 'secret', SMTP_HOST: 'smtp.example.com', EMAIL_FROM: 'live@example.com', NUXT_SESSION_PASSWORD: 'live-session', NUXT_PUBLIC_TENANT_BASE_DOMAIN: 'live.example.com', NUXT_PUBLIC_APP_URL: 'https://live.example.com', NUXT_WEB_PUSH_PRIVATE_KEY: 'live-key', NITRO_PORT: '3000', NODE_OPTIONS: '--require production-hook.cjs', OPENDOJO_PUBLIC_DIR: '/production/uploads' }
  const environment = demoProcessEnvironment(original, demoUrl, 'independent-demo-session', '/local-demo/public')
  for (const key of ['SMTP_HOST', 'EMAIL_FROM', 'NUXT_RAZORPAY_KEY_ID', 'NUXT_RAZORPAY_KEY_SECRET', 'NUXT_PUBLIC_TENANT_BASE_DOMAIN', 'NUXT_WEB_PUSH_PRIVATE_KEY', 'NODE_OPTIONS']) assert.equal(environment[key], undefined)
  assert.equal(environment.DATABASE_URL, demoUrl)
  assert.equal(environment.NUXT_SESSION_PASSWORD, 'independent-demo-session')
  assert.equal(environment.OPENDOJO_PUBLIC_DIR, '/local-demo/public')
  assert.equal(environment.NUXT_PUBLIC_APP_URL, 'http://localhost:3100')
  assert.equal(environment.HOST, '127.0.0.1')
  assert.equal(original.NUXT_SESSION_PASSWORD, 'live-session', 'The parent process is unchanged')
})
