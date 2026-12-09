import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve, sep } from 'node:path'

// Uses an isolated Chrome profile and the disposable integration-test server.
export async function checkReceiptBrowser(base: string, cookie: string, studentId: number, checkDraft: () => Promise<void>, campReference?: string, campFeeLabel = 'Camp / event', reviewReference?: string) {
  const executable = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
  assert.ok(existsSync(executable), 'Chrome is required for the requested browser check')
  const profile = mkdtempSync(join(tmpdir(), 'opendojo-receipt-browser-'))
  assert.ok(resolve(profile).startsWith(resolve(tmpdir()) + sep))
  assert.match(basename(profile), /^opendojo-receipt-browser-/)
  const chrome = spawn(executable, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-sync', '--disable-extensions', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { windowsHide: true, stdio: 'ignore' })
  let socket: WebSocket | undefined
  let failureDetails: (() => Promise<string>) | undefined
  let commandId = 0
  const browserErrors: string[] = []
  const requests = new Map<number, { resolve: (value: any) => void, reject: (error: Error) => void }>()
  const pause = () => new Promise(resolve => setTimeout(resolve, 100))
  const until = async (condition: () => boolean | Promise<boolean>, label: string) => {
    for (let index = 0; index < (process.env.COLLECTION_SERVER_DEV === '1' ? 1200 : 300); index++) { if (await condition()) return; await pause() }
    throw new Error(`Timed out: ${label}${failureDetails ? `\n${await failureDetails().catch(() => '')}` : ''}\n${browserErrors.join('\n')}`)
  }
  try {
    const portFile = join(profile, 'DevToolsActivePort')
    let port = 0
    await until(() => { try { port = Number(readFileSync(portFile, 'utf8').split('\n')[0]); return Number.isInteger(port) && port > 0 } catch { return false } }, 'isolated Chrome startup')
    let debuggerUrl = ''
    await until(async () => {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json() as Array<{ type: string, webSocketDebuggerUrl: string }>
      debuggerUrl = targets.find(target => target.type === 'page')?.webSocketDebuggerUrl || ''
      return !!debuggerUrl
    }, 'Chrome page target')
    socket = new WebSocket(debuggerUrl)
    await new Promise<void>((resolve, reject) => { socket!.addEventListener('open', () => resolve(), { once: true }); socket!.addEventListener('error', () => reject(new Error('Chrome connection failed')), { once: true }) })
    socket.addEventListener('message', event => {
      const result = JSON.parse(String(event.data))
      if (result.method === 'Runtime.exceptionThrown') browserErrors.push(result.params.exceptionDetails.exception?.description || result.params.exceptionDetails.text)
      if (result.method === 'Network.loadingFailed') browserErrors.push(`${result.params.type}: ${result.params.errorText}${result.params.blockedReason ? ` (${result.params.blockedReason})` : ''}`)
      if (result.method === 'Network.responseReceived' && result.params.response.status >= 400) browserErrors.push(`${result.params.response.status}: ${result.params.response.url}`)
      const pending = requests.get(result.id)
      if (!pending) return
      requests.delete(result.id)
      if (result.error) pending.reject(new Error(result.error.message))
      else pending.resolve(result.result)
    })
    const send = (method: string, params: Record<string, unknown> = {}): Promise<any> => new Promise((resolve, reject) => {
      const id = ++commandId
      const timeout = setTimeout(() => { requests.delete(id); reject(new Error(`Chrome command timed out: ${method}`)) }, process.env.COLLECTION_SERVER_DEV === '1' ? 30000 : 10000)
      requests.set(id, { resolve: value => { clearTimeout(timeout); resolve(value) }, reject: error => { clearTimeout(timeout); reject(error) } })
      socket!.send(JSON.stringify({ id, method, params }))
    })
    const evaluate = async (expression: string): Promise<any> => {
      const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
      return result.result.value
    }
    failureDetails = () => evaluate('JSON.stringify({ url: location.href, text: document.body.innerText.slice(0, 6000) })')
    const click = async (element: string) => {
      let position
      try {
        await until(async () => {
          position = await evaluate(`(async () => { const element = ${element}; if (!element) return null; element.scrollIntoView({ behavior: 'instant', block: 'center' }); await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); const rect = element.getBoundingClientRect(); const point = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }; return element.contains(document.elementFromPoint(point.x, point.y)) ? point : null; })()`)
          return !!position
        }, 'button ready to click')
      } catch {
        writeFileSync('.cache/simple-receipt-browser-failure.html', await evaluate('document.documentElement.outerHTML'))
        throw new Error(`Could not click: ${element}\n${await failureDetails!()}`)
      }
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...position, button: 'left', clickCount: 1 })
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...position, button: 'left', clickCount: 1 })
    }
    await send('Page.enable')
    await send('Runtime.enable')
    await send('Network.enable')
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 960, deviceScaleFactor: 1, mobile: false })
    await send('Network.setCookies', { cookies: cookie.split('; ').map(part => { const separator = part.indexOf('='); const name = part.slice(0, separator); return { name, value: part.slice(separator + 1), url: base, path: '/', secure: name.startsWith('__Host-') || name.startsWith('__Secure-') } }) })
    await send('Page.navigate', { url: `${base}/fees?id=${studentId}` })
    const form = 'Array.from(document.querySelectorAll(\'form\')).find(form => form.textContent.includes(\'Monthly fees\') && form.textContent.includes(\'Save receipt\'))'
    const hydrated = 'document.querySelector(\'#__nuxt\')?.__vue_app__?.config.globalProperties.$nuxt?.isHydrating === false'
    await until(() => evaluate(`${hydrated} && !!(${form})`), 'receipt hydration')
    assert.equal(await evaluate(`(${form}).querySelector('[role="checkbox"]').getAttribute('aria-checked')`), 'true')
    assert.equal(await evaluate(`(${form}).querySelectorAll('h4').length`), 0)
    const addButton = `Array.from((${form}).querySelectorAll('button')).find(button => button.textContent.trim() === 'Add fees')`
    await click(addButton)
    await until(() => evaluate(`(${form}).querySelectorAll('h4').length === 1`), 'adding a fee row')
    await click(`(${form}).querySelector('[aria-label="Remove additional fee 1"]')`)
    await until(() => evaluate(`(${form}).querySelectorAll('h4').length === 0`), 'removing a fee row')
    await click(addButton)
    await until(() => evaluate(`(${form}).querySelectorAll('h4').length === 1`), 'second fee row')
    const row = `(${form}).querySelector('h4').parentElement.parentElement`
    await click(`(${row}).querySelector('button[aria-haspopup="listbox"]')`)
    await until(() => evaluate('Array.from(document.querySelectorAll(\'[role=option]\')).some(option => option.textContent.trim() === \'Uniform\')'), 'uniform option')
    await click('Array.from(document.querySelectorAll(\'[role=option]\')).find(option => option.textContent.trim() === \'Uniform\')')
    await until(() => evaluate(`Array.from((${row}).querySelectorAll('input')).some(input => input.value === 'Uniform')`), 'selected uniform fee')
    const setValue = async (input: string, value: string) => evaluate(`(() => { const input = ${input}; input.value = ${JSON.stringify(value)}; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); })()`)
    await setValue(`(${row}).querySelector('input[type=number]')`, '7.50')
    await setValue(`(${form}).querySelector('section input[type=number]')`, '10.00')
    await checkDraft()
    if (reviewReference) {
      const management = 'Array.from(document.querySelectorAll(\'details\')).find(details => details.querySelector(\'summary\')?.textContent === \'Manage fees and refunds\')'
      await evaluate(`(${management}).open = true`)
      await setValue(`(${management}).querySelector('input[placeholder="EV-..."]')`, reviewReference)
      const linkButton = `Array.from((${management}).querySelectorAll('button')).find(button => button.textContent.trim() === 'Link existing booking' || button.textContent.trim() === 'Confirm and link booking')`
      await click(linkButton)
      const review = 'document.querySelector(\'[data-booking-identity-review]\')'
      await until(() => evaluate(`!!(${review})`), 'mismatched registration review')
      assert.equal(await evaluate(`(${review}).textContent.includes('2011-01-01')`), true, 'Registration birth date is visible for review')
      assert.equal(await evaluate(`(${review}).textContent.includes('2010-01-01')`), true, 'Student profile birth date is visible for comparison')
      assert.equal(await evaluate(`(${linkButton}).disabled`), true, 'Confirmation requires identity verification and a reason')
      await click(`(${review}).querySelector('[role=checkbox]')`)
      await setValue(`(${review}).querySelector('input:not([type=checkbox]):not([type=hidden])')`, 'Verified registration with the parent; original birth date was mistyped')
      await until(() => evaluate(`!(${linkButton}).disabled`), 'explicit booking confirmation')
      await click(linkButton)
      await until(() => evaluate(`!(${review}) && (${management}).querySelector('input[placeholder="EV-..."]')?.value === ''`), 'linking the reviewed booking')
      assert.equal(await evaluate(`Number((${form}).querySelector('section input[type=number]').value)`), 10, 'Reviewing a booking preserves the receipt draft')
      await evaluate(`(${management}).open = false`)
      console.log('PASS: mismatched booking details are compared, explicit confirmation is required, and the receipt draft is preserved')
    }
    const screenshot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    writeFileSync('.cache/simple-receipt-preview.png', Buffer.from(screenshot.data, 'base64'))
    await click(`Array.from((${form}).querySelectorAll('button')).find(button => button.textContent.trim() === 'Save receipt')`)
    await until(() => evaluate('document.body.textContent.includes(\'Receipt saved\')'), 'saving the browser receipt')
    const receiptHref = await evaluate('Array.from(document.querySelectorAll(\'a\')).find(link => link.textContent.includes(\'Download receipt\'))?.getAttribute(\'href\')')
    const match = /\/api\/fee-collections\/(\d+)\/receipt/.exec(receiptHref || '')
    assert.ok(match, 'Saved receipt PDF link is shown')
    const receiptId = Number(match[1])
    let campReceiptId: number | undefined
    if (campReference) {
      await send('Page.navigate', { url: `${base}/receipts` })
      const original = `document.querySelector('a[href="/api/fee-collections/${receiptId}/receipt"]').parentElement.parentElement`
      await until(() => evaluate(`location.pathname === '/receipts' && ${hydrated} && !!document.querySelector('a[href="/api/fee-collections/${receiptId}/receipt"]')`), 'receipts page')
      assert.equal(await evaluate('document.querySelectorAll(\'table\').length'), 1, 'One unified receipts table')
      assert.equal(await evaluate('document.querySelector(\'table\').textContent.includes(\'RCP-UNIFIED-LIST\')'), true)
      const receiptKeys = await evaluate('Array.from(document.querySelectorAll(\'tr[data-receipt-key]\')).map(row => row.dataset.receiptKey)') as string[]
      assert.equal(new Set(receiptKeys).size, receiptKeys.length, 'Payment and collection IDs cannot collide')
      const dates = await evaluate('Array.from(document.querySelectorAll(\'tr[data-receipt-date]\')).map(row => row.dataset.receiptDate)') as string[]
      assert.deepEqual(dates, [...dates].sort().reverse())
      await click(`Array.from((${original}).querySelectorAll('button')).find(button => button.textContent.trim() === 'Refund')`)
      await until(() => evaluate('Array.from(document.querySelectorAll(\'details\')).some(details => details.open && details.querySelector(\'summary\')?.textContent === \'Manage fees and refunds\')'), 'collection refund opens fee and refund controls')
      await click('document.querySelector(\'[role=dialog]\').querySelector(\'button[aria-label="Close"]\')')
      await until(() => evaluate('!document.querySelector(\'[role=dialog]\')'), 'closing refund editor')
      await click(`Array.from((${original}).querySelectorAll('button')).find(button => button.textContent.includes('Edit / Add fees'))`)
      await until(() => evaluate(`!!(${form})`), 'receipt editor')
      assert.equal(await evaluate(`(${form}).querySelector('[role="checkbox"]').getAttribute('aria-checked')`), 'false', 'Editing does not repeat monthly fees')
      assert.deepEqual(await evaluate(`Array.from((${form}).querySelectorAll('[data-existing-receipt] input[type=number]')).map(input => input.value)`), ['10', '7.5'], 'Original receipt amounts are prefilled')
      await setValue(`(${form}).querySelector('[data-existing-receipt] input[type=number]')`, '11.00')
      await setValue(`(${form}).querySelector('input[placeholder="Describe the correction or added fees"]')`, 'Correct tuition and include the confirmed camp')
      await click(addButton)
      await until(() => evaluate(`(${form}).querySelectorAll('h4').length === 1`), 'camp fee row')
      await click(`(${row}).querySelector('button[aria-haspopup="listbox"]')`)
      await until(() => evaluate(`Array.from(document.querySelectorAll('[role=option]')).some(option => option.textContent.trim() === ${JSON.stringify(campFeeLabel)})`), 'camp fee option')
      await click(`Array.from(document.querySelectorAll('[role=option]')).find(option => option.textContent.trim() === ${JSON.stringify(campFeeLabel)})`)
      await until(() => evaluate(`(${row}).textContent.includes('Choose a camp or event')`), 'camp selection placeholder')
      await setValue(`(${row}).querySelector('input[type=number]')`, '5.00')
      const saveButton = `Array.from((${form}).querySelectorAll('button')).find(button => button.textContent.trim() === 'Save receipt')`
      assert.equal(await evaluate(`(${saveButton}).disabled`), true, 'A missing booking is caught before submitting')
      await click(`(${row}).querySelectorAll('button[aria-haspopup="listbox"]')[1]`)
      const campOption = 'Array.from(document.querySelectorAll(\'[role=option]\')).find(option => option.textContent.includes(\'Browser booking link camp - Check participation\'))'
      await until(() => evaluate(`!!(${campOption})`), 'unregistered camp is listed in the camp dropdown')
      const campScreenshot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
      writeFileSync('.cache/camp-event-dropdown.png', Buffer.from(campScreenshot.data, 'base64'))
      await click(campOption)
      await until(() => evaluate(`!!(${form}) && !(${saveButton}).disabled && (${row}).querySelector('input[type=number]').value === '100'`), 'linked booking automatically selected with its balance')
      assert.equal(await evaluate('document.querySelectorAll(\'form.booking-form\').length'), 0, 'Confirmed public participation never opens another registration form')
      assert.equal(await evaluate(`(${row}).textContent.includes('Using existing confirmed booking ${campReference}')`), true)
      await setValue(`(${row}).querySelector('input[type=number]')`, '5.00')
      await click(saveButton)
      await until(() => evaluate('document.body.textContent.includes(\'Receipt saved\')'), 'saving the camp receipt')
      const campHref = await evaluate('Array.from(document.querySelectorAll(\'a\')).find(link => link.textContent.includes(\'Download receipt\'))?.getAttribute(\'href\')')
      const campMatch = /\/api\/fee-collections\/(\d+)\/receipt/.exec(campHref || '')
      assert.ok(campMatch)
      campReceiptId = Number(campMatch[1])
      assert.equal(campReceiptId, receiptId, 'Editing and adding camp fees updates the original receipt')
      await until(() => evaluate(`Array.from((${form}).querySelectorAll('[data-existing-receipt] input[type=number]')).length === 3`), 'saved receipt reloads all original and added fees')
      assert.deepEqual(await evaluate(`Array.from((${form}).querySelectorAll('[data-existing-receipt] input[type=number]')).map(input => input.value)`), ['11', '7.5', '5'])
      await click('document.querySelector(\'[role=dialog]\').querySelector(\'button[aria-label="Close"]\')')
      await until(() => evaluate('!document.querySelector(\'[role=dialog]\')'), 'closing saved receipt editor')
      assert.equal(await evaluate(`document.querySelectorAll('a[href="/api/fee-collections/${receiptId}/receipt"]').length`), 1, 'The same receipt appears once after editing')
      console.log('PASS: editing prefilled receipt amounts and adding a confirmed camp fee saves the same receipt without another registration or duplicate receipt')
    }
    console.log('PASS: browser monthly default, add/remove fee rows, unsaved draft isolation and one-click receipt save')
    await send('Browser.close').catch(() => {})
    return { receiptId, campReceiptId }
  } finally {
    socket?.close()
    await new Promise<void>(resolve => { if (chrome.exitCode !== null) resolve(); else { const timer = setTimeout(resolve, 5000); chrome.once('exit', () => { clearTimeout(timer); resolve() }) } })
    if (chrome.exitCode === null) chrome.kill()
    for (let attempt = 0; attempt < 10; attempt++) { try { rmSync(profile, { recursive: true, force: true }); break } catch { await pause() } }
  }
}
