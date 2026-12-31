import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve, sep } from 'node:path'
import { eq } from 'drizzle-orm'

export async function checkGradingHttp(databaseUrl: string, fixture: { owner: { id: number, email: string }, student: { id: number }, exam: { id: number }, orangeId: number, orgId: number }) {
  const { db, tables } = await import('../server/utils/database')
  const authRequire = createRequire(import.meta.resolve('nuxt-auth-utils'))
  const { Scrypt } = await import(pathToFileURL(authRequire.resolve('@adonisjs/hash/drivers/scrypt')).href)
  const password = `Test-${randomUUID()}`
  await db.update(tables.users).set({ passwordHash: await new Scrypt({}).make(password) }).where(eq(tables.users.id, fixture.owner.id))
  const port = await new Promise<number>((resolve, reject) => { const socket = createServer(); socket.once('error', reject); socket.listen(0, '127.0.0.1', () => { const address = socket.address(); assert.ok(address && typeof address !== 'string'); socket.close(() => resolve(address.port)) }) })
  const base = `http://127.0.0.1:${port}`
  writeFileSync('.cache/grading-http-empty.env', '')
  const server = spawn('node', ['node_modules/nuxt/bin/nuxt.mjs', 'dev', '--no-fork', '--dotenv', '.cache/grading-http-empty.env', '--host', '127.0.0.1', '--port', String(port)], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NODE_ENV: 'development', NUXT_BUILD_DIR: '.nuxt-grading-test', DATABASE_URL: databaseUrl, NUXT_SESSION_PASSWORD: randomUUID() + randomUUID(), NUXT_SESSION_NAME: 'opendojos-grading-test', NUXT_SESSION_COOKIE_SECURE: 'false', NUXT_ENFORCE_APP_SUBDOMAINS: 'false', NUXT_TENANT_BASE_DOMAIN: '', NUXT_PUBLIC_TENANT_BASE_DOMAIN: '', NUXT_APP_URL: base, NUXT_PUBLIC_APP_URL: base } })
  let logs = ''
  server.stdout.on('data', data => { logs = (logs + String(data)).slice(-15000) })
  server.stderr.on('data', data => { logs = (logs + String(data)).slice(-15000) })
  try {
    let ready = false
    for (let i = 0; i < 600; i++) {
      if (server.exitCode !== null) throw new Error(`Owned test server exited: ${logs}`)
      try { if ((await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(3000) })).ok) { ready = true; break } } catch { /* wait for owned test server */ }
      await new Promise(resolve => setTimeout(resolve, 500))
    }
    assert.ok(ready, logs)
    const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ email: fixture.owner.email, password }), signal: AbortSignal.timeout(120000) })
    assert.equal(login.status, 200, await login.clone().text())
    const cookie = login.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
    const list = await fetch(`${base}/api/grading-exams`, { headers: { cookie }, signal: AbortSignal.timeout(120000) })
    assert.equal(list.status, 200)
    assert.equal((await list.json() as any[]).find(exam => exam.id === fixture.exam.id).canCompleteSyllabus, true)
    assert.equal((await fetch(`${base}/api/grading-exams/${fixture.exam.id}/attempts`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ studentId: fixture.student.id, targetBeltRankId: fixture.orangeId, feeAmount: 5000, completeSyllabus: true }) })).status, 401)
    // Compile the first SSR page before Chrome's shorter command timeout starts.
    const page = await fetch(`${base}/grading-exams`, { headers: { cookie }, signal: AbortSignal.timeout(240000) })
    assert.equal(page.status, 200, await page.clone().text())
    assert.doesNotMatch(await page.text(), /Internal Server Error/)
    console.log('PASS: authenticated grading API access and SSR page; checking browser selection')
    await checkBrowser(base, cookie, fixture.exam.id)
    const attempt = await db.query.gradingExamAttempts.findFirst({ where: eq(tables.gradingExamAttempts.studentId, fixture.student.id) })
    assert.equal(attempt!.targetBeltRankId, fixture.orangeId)
    const response = await fetch(`${base}/api/students/${fixture.student.id}/syllabus`, { headers: { cookie }, signal: AbortSignal.timeout(120000) })
    assert.equal(response.status, 200)
    const progress = await response.json() as any
    assert.equal(progress.ready, true)
    assert.equal(progress.targetRank.id, fixture.orangeId)
    assert.equal(progress.student.currentBeltRankId === fixture.orangeId, false)
    console.log('PASS: authenticated grading HTTP endpoints and browser selection of a non-next target belt, automatic cumulative syllabus completion and unchanged current belt')
  } catch (error) {
    writeFileSync('.cache/grading-target-http-failure.log', logs)
    throw error
  } finally {
    server.kill()
    await new Promise<void>(resolve => { if (server.exitCode !== null) resolve(); else server.once('exit', () => resolve()) })
  }
}

async function checkBrowser(base: string, cookie: string, examId: number) {
  const executable = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
  assert.ok(existsSync(executable))
  const profile = mkdtempSync(join(tmpdir(), 'opendojo-grading-browser-'))
  assert.ok(resolve(profile).startsWith(resolve(tmpdir()) + sep)); assert.match(basename(profile), /^opendojo-grading-browser-/)
  const chrome = spawn(executable, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-sync', '--disable-extensions', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { windowsHide: true, stdio: 'ignore' })
  let socket: WebSocket | undefined
  let failureHtml: (() => Promise<string>) | undefined
  const pause = () => new Promise(resolve => setTimeout(resolve, 100))
  const until = async (check: () => Promise<any>, label: string) => { for (let i = 0; i < 1800; i++) { if (await check()) return; await pause() }; throw new Error(`Browser timed out: ${label}`) }
  try {
    let port = 0
    await until(async () => { try { port = Number(readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]); return port > 0 } catch { return false } }, 'Chrome startup')
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json() as Array<{ type: string, webSocketDebuggerUrl: string }>
    socket = new WebSocket(targets.find(target => target.type === 'page')!.webSocketDebuggerUrl)
    await new Promise<void>((resolve, reject) => { socket!.addEventListener('open', () => resolve(), { once: true }); socket!.addEventListener('error', () => reject(new Error('Chrome connection failed')), { once: true }) })
    let id = 0
    const pending = new Map<number, { resolve: (result: any) => void, reject: (error: Error) => void }>()
    const errors: string[] = []
    socket.addEventListener('message', event => {
      const message = JSON.parse(String(event.data))
      if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text)
      const call = pending.get(message.id); if (!call) return; pending.delete(message.id)
      if (message.error) call.reject(new Error(message.error.message)); else call.resolve(message.result)
    })
    const send = (method: string, params: Record<string, unknown> = {}): Promise<any> => new Promise((resolve, reject) => { const callId = ++id; const timeout = setTimeout(() => { pending.delete(callId); reject(new Error(`Chrome command timed out: ${method}`)) }, 30000); pending.set(callId, { resolve: value => { clearTimeout(timeout); resolve(value) }, reject: error => { clearTimeout(timeout); reject(error) } }); socket!.send(JSON.stringify({ id: callId, method, params })) })
    const evaluate = async (expression: string) => { const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text); return result.result.value }
    failureHtml = () => evaluate('document.documentElement.outerHTML')
    const click = async (expression: string) => {
      let point: any
      await until(async () => { point = await evaluate(`(async () => { const element = ${expression}; if (!element) throw new Error(${JSON.stringify('Element missing: ' + expression)}); element.scrollIntoView({ behavior: 'instant', block: 'center' }); await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); const rect = element.getBoundingClientRect(); const point = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }; return element.contains(document.elementFromPoint(point.x, point.y)) ? point : null; })()`); return !!point }, 'control ready for click')
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 }); await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 })
    }
    await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable')
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1050, deviceScaleFactor: 1, mobile: false })
    await send('Network.setCookies', { cookies: cookie.split('; ').map(part => { const i = part.indexOf('='); return { name: part.slice(0, i), value: part.slice(i + 1), url: base, path: '/' } }) })
    await send('Page.navigate', { url: `${base}/grading-exams` })
    const form = `document.querySelector('[data-grading-candidate-form="${examId}"]')`
    await until(() => evaluate(`!!(${form}) && document.querySelector('#__nuxt')?.__vue_app__?.config.globalProperties.$nuxt?.isHydrating === false`), 'grading page hydration')
    await click(`(${form}).querySelectorAll('button[role="combobox"]')[0]`)
    await until(() => evaluate(`Array.from(document.querySelectorAll('[role=option]')).some(option => option.textContent.includes('Browser Player'))`), 'all active students available')
    await click(`Array.from(document.querySelectorAll('[role=option]')).find(option => option.textContent.includes('Browser Player'))`)
    await until(() => evaluate(`document.querySelectorAll('[role=option]').length === 0`), 'student dropdown closed')
    await click(`(${form}).querySelectorAll('button[role="combobox"]')[1]`)
    await until(() => evaluate(`Array.from(document.querySelectorAll('[role=option]')).some(option => option.textContent.includes('Orange'))`), 'organization higher belt list')
    await click(`Array.from(document.querySelectorAll('[role=option]')).find(option => option.textContent.includes('Orange'))`)
    await evaluate(`(() => { const input = (${form}).querySelector('input[type=number]'); input.value = '50'; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); })()`)
    assert.equal(await evaluate(`(${form}).querySelector('[role=checkbox]').getAttribute('aria-checked')`), 'true')
    await click(`(${form}).querySelector('button[type=submit]')`)
    await until(() => evaluate(`document.body.textContent.includes('Syllabus completed and student assigned')`), 'assigning selected target and completing syllabus')
    assert.equal(await evaluate(`!!Array.from(document.querySelectorAll('#grading-exam-${examId} tbody tr')).find(row => row.textContent.includes('Browser Player') && row.textContent.includes('Orange') && row.textContent.includes('White'))`), true)
    const readinessRow = 'Array.from(document.querySelectorAll(\'tr\')).find(row => row.querySelector(\'td\')?.textContent.trim() === \'Browser Player\')'
    await until(() => evaluate(`(${readinessRow})?.querySelectorAll('td')[2]?.textContent.includes('Orange') && !(${readinessRow}).textContent.includes('0/2 required syllabus items ready')`), 'readiness panel refresh after assignment')
    const screenshot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    writeFileSync('.cache/grading-selected-target.png', Buffer.from(screenshot.data, 'base64'))
    assert.deepEqual(errors, [])
    await send('Browser.close').catch(() => {})
  } catch (error) {
    if (failureHtml) writeFileSync('.cache/grading-browser-failure.html', await failureHtml().catch(() => 'Browser state unavailable'))
    throw error
  } finally {
    socket?.close()
    await new Promise<void>(resolve => { if (chrome.exitCode !== null) resolve(); else { const timer = setTimeout(resolve, 5000); chrome.once('exit', () => { clearTimeout(timer); resolve() }) } })
    if (chrome.exitCode === null) chrome.kill()
    for (let i = 0; i < 10; i++) { try { rmSync(profile, { recursive: true, force: true }); break } catch { await pause() } }
  }
}
