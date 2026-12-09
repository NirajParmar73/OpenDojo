import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { eq } from 'drizzle-orm'
import { defaultEventFormSettings } from '../shared/types/events'

export async function runCollectionHttpChecks(databaseUrl: string, organizationId: number, ownerId: number, managerId: number, studentId: number, outsideStudentId: number, mixedManagerId: number) {
  const { db, tables } = await import('../server/utils/database')
  const authRequire = createRequire(import.meta.resolve('nuxt-auth-utils'))
  const { Scrypt } = await import(pathToFileURL(authRequire.resolve('@adonisjs/hash/drivers/scrypt')).href)
  const password = `Test-${randomUUID()}`
  const passwordHash = await new Scrypt({}).make(password)
  await db.update(tables.users).set({ passwordHash }).where(eq(tables.users.id, ownerId))
  await db.update(tables.users).set({ passwordHash }).where(eq(tables.users.id, managerId))
  await db.update(tables.users).set({ passwordHash }).where(eq(tables.users.id, mixedManagerId))
  const student = await db.query.students.findFirst({ where: eq(tables.students.id, studentId) })
  const outsideStudent = await db.query.students.findFirst({ where: eq(tables.students.id, outsideStudentId) })
  const [outsideUser] = await db.insert(tables.users).values({ organizationId, name: 'Other branch head', role: 'dojo_head', email: 'outside-http@collections.example.test', passwordHash }).returning()
  await db.insert(tables.assignments).values({ userId: outsideUser!.id, role: 'dojo_head', scopeType: 'dojo', scopeId: outsideStudent!.dojoId! })
  const port = await new Promise<number>((resolve, reject) => { const socket = createServer(); socket.once('error', reject); socket.listen(0, '127.0.0.1', () => { const address = socket.address(); assert.ok(address && typeof address !== 'string'); socket.close(() => resolve(address.port)) }) })
  const base = `http://127.0.0.1:${port}`
  const development = process.env.COLLECTION_SERVER_DEV === '1'
  const serverArgs = development ? ['node_modules/nuxt/bin/nuxt.mjs', 'dev', '--no-fork', '--host', '127.0.0.1', '--port', String(port)] : ['.output/server/index.mjs']
  const server = spawn(process.execPath.includes('bun') ? 'node' : process.execPath, serverArgs, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...(development ? { NODE_ENV: 'development', NUXT_BUILD_DIR: '.nuxt-collections-test' } : {}), DATABASE_URL: databaseUrl, HOST: '127.0.0.1', PORT: String(port), NUXT_SESSION_PASSWORD: randomUUID() + randomUUID(), NUXT_SESSION_NAME: 'opendojos-test-session', NUXT_SESSION_COOKIE_SECURE: 'false', NUXT_ENFORCE_APP_SUBDOMAINS: 'false', NUXT_TENANT_BASE_DOMAIN: '', NUXT_PUBLIC_TENANT_BASE_DOMAIN: '', NUXT_APP_URL: base, NUXT_PUBLIC_APP_URL: base } })
  let logs = ''
  server.stdout.on('data', value => { logs = (logs + String(value)).slice(-10000) })
  server.stderr.on('data', value => { logs = (logs + String(value)).slice(-10000) })
  const request = (path: string, options: RequestInit = {}, cookie = '') => fetch(base + path, { signal: AbortSignal.timeout(development ? 120000 : 30000), ...options, headers: { ...(cookie ? { cookie } : {}), ...(options.body ? { 'content-type': 'application/json', origin: base } : {}), ...options.headers } }).catch(error => { throw new Error(`HTTP ${options.method || 'GET'} ${path}: ${error.message}`, { cause: error }) })
  const json = (method: string, body: unknown) => ({ method, body: JSON.stringify(body) })
  const login = async (id: number) => { const user = await db.query.users.findFirst({ where: eq(tables.users.id, id) }); const response = await request('/api/auth/login', json('POST', { email: user!.email, password })); assert.equal(response.status, 200, await response.clone().text()); return response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ') }
  const expectPdf = async (path: string, cookie: string) => { const response = await request(path, {}, cookie); assert.equal(response.status, 200, response.ok ? '' : await response.text()); assert.match(response.headers.get('content-type') || '', /application\/pdf/); const bytes = Buffer.from(await response.arrayBuffer()); assert.ok(bytes.length > 500); assert.equal(bytes.subarray(0, 4).toString(), '%PDF') }
  try {
    let ready = false
    for (let attempt = 0; attempt < (development ? 480 : 120); attempt++) { if (server.exitCode !== null) throw new Error(`Test server exited: ${logs}`); try { if ((await request('/api/health')).ok) { ready = true; break } } catch { /* wait for the owned test server */ } await new Promise(resolve => setTimeout(resolve, 500)) }
    assert.ok(ready, `Server did not start: ${logs}`)
    const ownerCookie = await login(ownerId)
    const managerCookie = await login(managerId)
    const outsideCookie = await login(outsideUser!.id)
    const mixedCookie = await login(mixedManagerId)
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
    const financeBefore = await (await request('/api/finance/overview', {}, managerCookie)).json() as any
    const load = await request(`/api/students/${studentId}/collections`, {}, managerCookie)
    assert.equal(load.status, 200)
    assert.equal((await load.json() as any).canManage, true)
    assert.equal((await request(`/api/students/${outsideStudentId}/collections`, {}, managerCookie)).status, 403)
    const readOnlyBranch = await request(`/api/students/${outsideStudentId}/collections`, {}, mixedCookie)
    assert.equal(readOnlyBranch.status, 200)
    assert.equal((await readOnlyBranch.json() as any).canManage, false)
    const wrongRoleCharge = await request(`/api/students/${outsideStudentId}/charges`, json('POST', { type: 'equipment', label: 'Wrong branch fee', amount: 100, reason: 'Management is in another branch' }), mixedCookie)
    assert.equal(wrongRoleCharge.status, 403)
    const chargeResponse = await request(`/api/students/${studentId}/charges`, json('POST', { type: 'equipment', label: 'HTTP protective gear', amount: 1500, reason: 'Equipment supplied' }), managerCookie)
    assert.equal(chargeResponse.status, 200, await chargeResponse.clone().text())
    const charge = await chargeResponse.json() as any
    const correction = await request(`/api/students/${studentId}/charges/${charge.id}`, json('PATCH', { type: 'equipment', label: 'Corrected protective gear', amount: 1200, version: 1, reason: 'Correct listed price' }), managerCookie)
    assert.equal(correction.status, 200, await correction.clone().text())
    const collectionBody = { requestKey: randomUUID(), receivedOn: today, method: 'cash', lines: [{ chargeId: charge.id, amount: 500 }] }
    const collectionResponse = await request(`/api/students/${studentId}/collections`, json('POST', collectionBody), managerCookie)
    assert.equal(collectionResponse.status, 200, await collectionResponse.clone().text())
    const receipt = await collectionResponse.json() as any
    const retry = await request(`/api/students/${studentId}/collections`, json('POST', collectionBody), managerCookie)
    assert.equal((await retry.json() as any).id, receipt.id)
    await expectPdf(`/api/fee-collections/${receipt.id}/receipt`, managerCookie)
    assert.equal((await request(`/api/fee-collections/${receipt.id}/receipt`, {}, outsideCookie)).status, 404)
    assert.equal((await request(`/api/fee-collections/${receipt.id}/receipt`)).status, 401)
    const addition = await request(`/api/students/${studentId}/charges`, json('POST', { type: 'transport', label: 'Later transport fee', amount: 300, sourceCollectionId: receipt.id, reason: 'Added transport later' }), managerCookie)
    assert.equal(addition.status, 200)
    const refunded = await request(`/api/fee-collections/${receipt.id}/refunds`, json('POST', { requestKey: randomUUID(), allocationIndex: 0, amount: 200, refundedOn: today, method: 'cash', reason: 'Returned part of the equipment' }), managerCookie)
    assert.equal(refunded.status, 200, await refunded.clone().text())
    const after = await (await request(`/api/students/${studentId}/collections`, {}, managerCookie)).json() as any
    assert.equal(after.charges.find((row: any) => row.id === charge.id)!.outstanding, 900)
    const collectionList = await (await request('/api/fee-collections', {}, managerCookie)).json() as any[]
    const listedReceipt = collectionList.find(row => row.id === receipt.id)
    assert.equal(listedReceipt.refundedAmount, 200)
    assert.equal(listedReceipt.refundableAmount, 300)
    assert.ok(listedReceipt.dojoName)
    assert.ok(listedReceipt.feeLabels.includes('Corrected protective gear'))
    const financeAfter = await (await request('/api/finance/overview', {}, managerCookie)).json() as any
    assert.equal(financeAfter.summary.grossCollections, financeBefore.summary.grossCollections + 500)
    assert.equal(financeAfter.summary.allTimeRevenue, financeBefore.summary.allTimeRevenue + 300)
    assert.equal(financeAfter.additionalFeeRecords.find((row: any) => row.chargeId === charge.id)!.outstanding, 900)
    const editResponse = await request(`/api/receipt-edits/collection/${receipt.id}`, {}, managerCookie)
    assert.equal(editResponse.status, 200, await editResponse.clone().text())
    const editable = await editResponse.json() as any
    const amendment = { ...editable, requestKey: randomUUID(), reason: 'Correct bank reference on the original receipt', reference: 'UPDATED-REFERENCE', existingLines: editable.existingLines.map((line: any) => ({ key: line.key, amounts: line.parts.map((part: any) => part.amount) })), lines: [] }
    const countBeforeEdit = (await db.select().from(tables.feeCollections)).length
    const patched = await request(`/api/receipt-edits/collection/${receipt.id}`, json('PATCH', amendment), managerCookie)
    assert.equal(patched.status, 200, await patched.clone().text())
    const savedEdit = await patched.json() as any
    assert.equal(savedEdit.id, receipt.id)
    assert.equal(savedEdit.receiptNumber, receipt.receiptNumber)
    assert.equal(savedEdit.reference, 'UPDATED-REFERENCE')
    assert.equal((await db.select().from(tables.feeCollections)).length, countBeforeEdit)
    assert.equal((await request(`/api/receipt-edits/collection/${receipt.id}`, json('PATCH', amendment), managerCookie)).status, 200)
    assert.equal((await request(`/api/receipt-edits/collection/${receipt.id}`, json('PATCH', { ...amendment, requestKey: randomUUID() }), managerCookie)).status, 409)
    assert.equal((await request(`/api/receipt-edits/collection/${receipt.id}`, {}, outsideCookie)).status, 404)
    assert.equal((await request(`/api/receipt-edits/collection/${receipt.id}`, json('PATCH', amendment), outsideCookie)).status, 404)
    await expectPdf(`/api/fee-collections/${receipt.id}/receipt`, managerCookie)
    const eventBody = { name: 'HTTP branch camp', scopeDojoId: student!.dojoId, startDate: '2099-12-26', endDate: '2099-12-28', registrationDeadline: '2099-12-01', status: 'open', terms: 'Participation terms', prices: { student: 5000, parent: 0, transportOut: 0, transportReturn: 0, accommodation: 0, taxBps: 0 }, formSettings: { ...defaultEventFormSettings, submitLabel: 'Send registration', requirePhoto: false, requirePhysicalCopy: false } }
    const createEvent = await request('/api/events', json('POST', eventBody), managerCookie)
    assert.equal(createEvent.status, 200, await createEvent.clone().text())
    const camp = await createEvent.json() as any
    assert.equal((await request('/api/events', json('POST', { ...eventBody, scopeDojoId: outsideStudent!.dojoId }), managerCookie)).status, 403)
    assert.equal((await request('/api/events', json('POST', { ...eventBody, scopeDojoId: outsideStudent!.dojoId }), mixedCookie)).status, 403)
    assert.equal((await request(`/api/events/${camp.id}`, json('DELETE', {}), outsideCookie)).status, 403)
    const bookingResponse = await request(`/api/events/${camp.id}/bookings`, json('POST', { studentId, requestKey: randomUUID(), attendees: [{ type: 'student', name: `${student!.firstName} ${student!.lastName}` }], contactName: 'Parent', contactPhone: '9000000000', consent: { name: 'Parent', phone: '9000000000', accepted: true } }), managerCookie)
    assert.equal(bookingResponse.status, 200, await bookingResponse.clone().text())
    const booking = await bookingResponse.json() as any
    const resolvedBooking = await request(`/api/students/${studentId}/event-bookings/resolve`, json('POST', { eventId: camp.id }), managerCookie)
    assert.equal(resolvedBooking.status, 200, await resolvedBooking.clone().text())
    assert.equal((await resolvedBooking.json() as any).bookingId, booking.id)
    const addedCampFee = await request(`/api/students/${studentId}/event-bookings/${booking.id}/fees`, json('POST', { type: 'equipment', label: 'Camp equipment', amount: 500, version: booking.version, sourceCollectionId: receipt.id, reason: 'Add camp equipment' }), managerCookie)
    assert.equal(addedCampFee.status, 200, await addedCampFee.clone().text())
    const campPayment = await request(`/api/students/${studentId}/collections`, json('POST', { requestKey: randomUUID(), receivedOn: today, method: 'bank_transfer', lines: [{ bookingId: booking.id, amount: 2500 }] }), managerCookie)
    assert.equal(campPayment.status, 200, await campPayment.clone().text())
    const campReceipt = await campPayment.json() as any
    await expectPdf(`/api/fee-collections/${campReceipt.id}/receipt`, managerCookie)
    const eventDetail = await (await request(`/api/events/${camp.id}`, {}, managerCookie)).json() as any
    assert.equal(eventDetail.bookings[0]!.balance.outstanding, 3000)
    assert.equal(eventDetail.finances.collected, 2500)
    const laterCampFee = await request(`/api/students/${studentId}/event-bookings/${booking.id}/fees`, json('POST', { type: 'transport', label: 'Later camp transport', amount: 200, version: eventDetail.bookings[0]!.version, sourceCollectionId: campReceipt.id, reason: 'Transport added after payment' }), managerCookie)
    assert.equal(laterCampFee.status, 200, await laterCampFee.clone().text())
    const finalDetail = await (await request(`/api/events/${camp.id}`, {}, managerCookie)).json() as any
    assert.equal(finalDetail.bookings[0]!.balance.outstanding, 3200)
    assert.equal(finalDetail.finances.collected, 2500)
    const financeAfterCamp = await (await request('/api/finance/overview', {}, managerCookie)).json() as any
    assert.equal(financeAfterCamp.summary.grossCollections, financeAfter.summary.grossCollections)
    assert.equal(financeAfterCamp.summary.allTimeRevenue, financeAfter.summary.allTimeRevenue)
    await expectPdf(`/api/fee-collections/${campReceipt.id}/receipt`, managerCookie)
    await expectPdf(`/api/students/${studentId}/fee-report`, managerCookie)
    await db.insert(tables.payments).values({ studentId, amount: 250, tuitionAmount: 0, feeItems: [{ type: 'miscellaneous', label: 'Legacy fee', amount: 250 }], receiptNumber: 'RCP-UNIFIED-LIST', paymentDate: new Date('2020-01-01T12:00:00Z'), method: 'cash' })
    for (const path of ['/receipts', '/events/new', `/students/${studentId}`, `/fees?id=${studentId}`]) { const page = await request(path, {}, managerCookie); assert.equal(page.status, 200, path); assert.doesNotMatch(await page.text(), /Internal Server Error/) }
    const receiptsPage = await request('/receipts', {}, ownerCookie)
    const receiptsHtml = await receiptsPage.text()
    assert.match(receiptsHtml, new RegExp(receipt.receiptNumber))
    assert.match(receiptsHtml, /RCP-UNIFIED-LIST/)
    assert.equal((receiptsHtml.match(/<table\b/g) || []).length, 1, 'Both receipt sources render in one table')
    assert.ok(receiptsHtml.indexOf(receipt.receiptNumber) < receiptsHtml.indexOf('RCP-UNIFIED-LIST'), 'Newest received date is first')
    const collectionChild = await db.query.payments.findFirst({ where: eq(tables.payments.collectionId, receipt.id) })
    assert.ok(collectionChild)
    assert.doesNotMatch(receiptsHtml, new RegExp(collectionChild.receiptNumber), 'Collection child payments stay hidden')
    const eventPage = await request('/events/new', {}, managerCookie)
    assert.match(await eventPage.text(), /Organizing territory/)
    const linkResponse = await request(`/api/events/${camp.id}/public-registration`, json('PATCH', { action: 'enable' }), managerCookie)
    assert.equal(linkResponse.status, 200, await linkResponse.clone().text())
    const publicLink = await linkResponse.json() as any
    assert.equal((await request(`/api/public/events/${publicLink.token}/form`)).status, 200)
    assert.equal((await request(`/api/events/${camp.id}`, json('DELETE', {}), managerCookie)).status, 409)
    const cancelledBooking = await request(`/api/events/${camp.id}/bookings/${booking.id}`, json('PATCH', { version: finalDetail.bookings[0]!.version, status: 'cancelled', cancellationFee: 0 }), managerCookie)
    assert.equal(cancelledBooking.status, 200, await cancelledBooking.clone().text())
    const cancelEvent = await request(`/api/events/${camp.id}`, json('PATCH', { ...eventBody, status: 'cancelled' }), managerCookie)
    assert.equal(cancelEvent.status, 200, await cancelEvent.clone().text())
    const cancelledPage = await request(`/events/${camp.id}`, {}, managerCookie)
    assert.match(await cancelledPage.text(), /Delete event/)
    assert.equal((await request(`/api/events/${camp.id}`, json('DELETE', {}), outsideCookie)).status, 403)
    const deletion = await request(`/api/events/${camp.id}`, json('DELETE', {}), managerCookie)
    assert.equal(deletion.status, 200, await deletion.clone().text())
    assert.equal((await request(`/api/public/events/${publicLink.token}/form`)).status, 404)
    const visibleEvents = await (await request('/api/events', {}, ownerCookie)).json() as any
    assert.equal(visibleEvents.events.some((event: any) => event.id === camp.id), false)
    const financialEvents = await (await request('/api/events?includeDeleted=true', {}, ownerCookie)).json() as any
    assert.equal(financialEvents.events.find((event: any) => event.id === camp.id).finances.collected, 2500)
    assert.equal((await request(`/api/events/${camp.id}`, json('PATCH', eventBody), managerCookie)).status, 409)
    await expectPdf(`/api/fee-collections/${campReceipt.id}/receipt`, managerCookie)
    await expectPdf(`/api/students/${studentId}/fee-report`, managerCookie)
    const deletedPage = await request(`/events/${camp.id}`, {}, managerCookie)
    assert.match(await deletedPage.text(), /Deleted event/)
    const campRefund = await request(`/api/fee-collections/${campReceipt.id}/refunds`, json('POST', { requestKey: randomUUID(), allocationIndex: 0, amount: 500, refundedOn: today, method: 'bank_transfer', reason: 'Cancelled camp refund after deletion' }), managerCookie)
    assert.equal(campRefund.status, 200, await campRefund.clone().text())
    const archivedDetail = await (await request(`/api/events/${camp.id}`, {}, managerCookie)).json() as any
    assert.equal(archivedDetail.finances.collected, 2000)
    await expectPdf(`/api/events/${camp.id}/receipt?transactionId=${archivedDetail.ledger[0].id}`, managerCookie)
    console.log('PASS: HTTP cancelled camp deletion, hierarchy denials, retained statements and receipts, finance totals, post-deletion refunds and SSR delete controls')
    console.log('PASS: real HTTP hierarchy permissions, fee additions/corrections, collection retries, partial refunds, camp-only collection, statement and receipt PDFs, scope denials and admin SSR pages')
    const receiptPage = await request(`/fees?id=${studentId}`, {}, managerCookie)
    assert.equal(receiptPage.status, 200)
    const receiptHtml = await receiptPage.text()
    // This page loads its fee form on mount; browser checks verify the controls.
    assert.doesNotMatch(receiptHtml, /Internal Server Error/)
    const optionsResponse = await (await request(`/api/students/${studentId}/collections`, {}, managerCookie)).json() as any
    const monthly = optionsResponse.assignments.find((row: any) => row.frequency === 'monthly')
    const activeBooking = optionsResponse.bookings.find((row: any) => !['cancelled', 'waitlisted'].includes(row.status) && row.outstanding >= 400)
    assert.ok(monthly)
    assert.ok(activeBooking)
    const [simpleExam] = await db.insert(tables.gradingExams).values({ organizationId, dojoId: student!.dojoId!, name: 'One-save grading', scheduledAt: new Date('2099-12-01'), status: 'open' }).returning()
    const [simpleAttempt] = await db.insert(tables.gradingExamAttempts).values({ examId: simpleExam!.id, studentId, feeAmount: 900 }).returning()
    const beforeSimple = { charges: (await db.select().from(tables.studentFeeCharges)).length, payments: (await db.select().from(tables.payments)).length }
    const oneSaveBody = { requestKey: randomUUID(), receivedOn: today, method: 'cash', lines: [
      { assignmentId: monthly.id, billingPeriod: today.slice(0, 7), amount: 1000 },
      { newCharge: { key: randomUUID(), type: 'uniform', label: 'One-save uniform' }, amount: 700 },
      { newCharge: { key: randomUUID(), type: 'equipment', label: 'One-save equipment' }, amount: 300 },
      { bookingId: activeBooking.id, amount: 400 },
      { gradingAttemptId: simpleAttempt!.id, amount: 900 },
    ] }
    const oneSave = await request(`/api/students/${studentId}/collections`, json('POST', oneSaveBody), managerCookie)
    assert.equal(oneSave.status, 200, await oneSave.clone().text())
    const oneReceipt = await oneSave.json() as any
    assert.equal(oneReceipt.amount, 3300)
    assert.equal((await db.select().from(tables.studentFeeCharges)).length, beforeSimple.charges + 2)
    assert.equal((await db.select().from(tables.payments)).length, beforeSimple.payments + 4)
    const repeated = await request(`/api/students/${studentId}/collections`, json('POST', oneSaveBody), managerCookie)
    assert.equal((await repeated.json() as any).id, oneReceipt.id)
    const examList = await (await request('/api/grading-exams', {}, managerCookie)).json() as any[]
    assert.equal(examList.find(row => row.id === simpleExam!.id).attempts[0].paymentStatus, 'paid')
    assert.equal((await request(`/api/grading-exams/${simpleExam!.id}/attempts/${simpleAttempt!.id}`, json('PATCH', { paymentStatus: 'waived' }), managerCookie)).status, 409)
    assert.equal((await request(`/api/grading-exams/${simpleExam!.id}`, json('DELETE', {}), managerCookie)).status, 409)
    await expectPdf(`/api/fee-collections/${oneReceipt.id}/receipt`, managerCookie)
    const gradingIndex = oneReceipt.allocations.findIndex((row: any) => row.gradingAttemptId === simpleAttempt!.id)
    const gradingRefundResponse = await request(`/api/fee-collections/${oneReceipt.id}/refunds`, json('POST', { requestKey: randomUUID(), allocationIndex: gradingIndex, amount: 100, refundedOn: today, method: 'cash', reason: 'Grading part refund' }), managerCookie)
    assert.equal(gradingRefundResponse.status, 200, await gradingRefundResponse.clone().text())
    assert.equal((await db.query.gradingExamAttempts.findFirst({ where: eq(tables.gradingExamAttempts.id, simpleAttempt!.id) }))!.paymentStatus, 'pending')
    assert.equal((await request(`/api/grading-exams/${simpleExam!.id}/attempts/${simpleAttempt!.id}`, json('DELETE', {}), managerCookie)).status, 409)
    const beforeBadDraft = (await db.select().from(tables.studentFeeCharges)).length
    const badDraft = await request(`/api/students/${studentId}/collections`, json('POST', { ...oneSaveBody, requestKey: randomUUID(), lines: [{ newCharge: { key: randomUUID(), type: 'uniform', label: 'Failed draft' }, amount: 500 }, { bookingId: 999999, amount: 100 }] }), managerCookie)
    assert.equal(badDraft.status, 404)
    assert.equal((await db.select().from(tables.studentFeeCharges)).length, beforeBadDraft)
    await expectPdf(`/api/students/${studentId}/fee-report`, managerCookie)
    console.log('PASS: simple monthly-first receipt SSR, one-save draft fees, monthly/camp/grading table routing, retry protection, rollback, receipt PDF and grading refund integrity')
    if (process.env.RECEIPT_BROWSER_TEST === '1') {
      const { checkReceiptBrowser } = await import('./receipt-browser')
      const stateUser = await db.query.users.findFirst({ where: eq(tables.users.role, 'state_head') })
      assert.ok(stateUser)
      await db.update(tables.users).set({ passwordHash }).where(eq(tables.users.id, stateUser.id))
      const stateCookie = await login(stateUser.id)
      const [browserStudent] = await db.insert(tables.students).values({ organizationId, dojoId: student!.dojoId, firstName: 'Browser', lastName: 'Player', dateOfBirth: new Date('2010-01-01T12:00:00Z') }).returning()
      const monthlyAssignment = await db.query.studentFeeAssignments.findFirst({ where: eq(tables.studentFeeAssignments.id, monthly.id) })
      assert.ok(monthlyAssignment)
      await db.insert(tables.studentFeeAssignments).values({ studentId: browserStudent!.id, feePlanId: monthlyAssignment.feePlanId, startDate: new Date(`${today.slice(0, 7)}-01T00:00:00Z`) })
      await db.insert(tables.feePlans).values({ organizationId, dojoId: student!.dojoId, name: 'Browser camp fee', category: 'camp', frequency: 'one-time', amount: 10000 })
      const browserCampResponse = await request('/api/events', json('POST', { ...eventBody, name: 'Browser booking link camp', prices: { ...eventBody.prices, student: 10000 } }), stateCookie)
      assert.equal(browserCampResponse.status, 200, await browserCampResponse.clone().text())
      const browserCamp = await browserCampResponse.json() as any
      const [guestBooking] = await db.insert(tables.eventBookings).values({ eventId: browserCamp.id, reference: `EV-${randomUUID().slice(0, 8)}`, requestKey: randomUUID(), status: 'confirmed', contactName: 'Parent', contactPhone: '9000000000', guestProfile: { dateOfBirth: '2010-01-01', membershipNumber: '', dojoName: 'Public club', state: 'Gujarat', country: 'India' }, attendees: [{ id: randomUUID(), type: 'student', name: 'Browser Player', dateOfBirth: '2010-01-01', relationship: '', phone: '', email: '', meal: '', medicalNotes: '', transportOut: false, transportReturn: false, accommodation: false, room: '', busOut: '', busReturn: '', checkedInAt: null }], prices: { ...eventBody.prices, student: 10000 }, consent: { name: 'Parent', phone: '9000000000', accepted: true } }).returning()
      const reviewCampResponse = await request('/api/events', json('POST', { ...eventBody, name: 'Browser identity review camp' }), stateCookie)
      assert.equal(reviewCampResponse.status, 200, await reviewCampResponse.clone().text())
      const reviewCamp = await reviewCampResponse.json() as any
      const [reviewBooking] = await db.insert(tables.eventBookings).values({ eventId: reviewCamp.id, reference: `EV-${randomUUID().slice(0, 8)}`, requestKey: randomUUID(), status: 'confirmed', contactName: 'Parent', contactPhone: '9000000000', guestProfile: { ...guestBooking!.guestProfile!, dateOfBirth: '2011-01-01' }, attendees: guestBooking!.attendees.map(person => ({ ...person, id: randomUUID(), dateOfBirth: '2011-01-01' })), prices: { ...eventBody.prices, student: 0 }, consent: guestBooking!.consent }).returning()
      const unregisteredOptions = await (await request(`/api/students/${browserStudent!.id}/collections`, {}, stateCookie)).json() as any
      assert.equal(unregisteredOptions.bookings.length, 0)
      assert.ok(unregisteredOptions.events.some((event: any) => event.id === browserCamp.id), 'Camp catalog includes camps without a student booking')
      const beforeBrowser = { charges: (await db.select().from(tables.studentFeeCharges)).length, receipts: (await db.select().from(tables.feeCollections)).length }
      const browserReceipts = await checkReceiptBrowser(base, stateCookie, browserStudent!.id, async () => {
        assert.equal((await db.select().from(tables.studentFeeCharges)).length, beforeBrowser.charges)
        assert.equal((await db.select().from(tables.feeCollections)).length, beforeBrowser.receipts)
      }, guestBooking!.reference, 'Browser camp fee', reviewBooking!.reference)
      assert.equal((await db.query.eventBookings.findFirst({ where: eq(tables.eventBookings.id, reviewBooking!.id) }))!.studentId, browserStudent!.id)
      const browserReceipt = await db.query.feeCollections.findFirst({ where: eq(tables.feeCollections.id, browserReceipts.receiptId) })
      assert.equal(browserReceipt!.amount, 2350)
      assert.equal(browserReceipt!.allocations.length, 3)
      assert.equal((await db.select().from(tables.feeCollections)).length, beforeBrowser.receipts + 1, 'Edit saves keep the original receipt count')
      assert.equal((await db.select().from(tables.studentFeeCharges)).length, beforeBrowser.charges + 1)
      await expectPdf(`/api/fee-collections/${browserReceipts.receiptId}/receipt`, stateCookie)
      assert.ok(browserReceipts.campReceiptId)
      const campBrowserReceipt = await db.query.feeCollections.findFirst({ where: eq(tables.feeCollections.id, browserReceipts.campReceiptId) })
      assert.equal(campBrowserReceipt!.id, browserReceipt!.id)
      assert.equal(campBrowserReceipt!.receiptNumber, browserReceipt!.receiptNumber)
      assert.equal(campBrowserReceipt!.amount, 2350)
      assert.equal(campBrowserReceipt!.allocations.length, 3)
      assert.equal(campBrowserReceipt!.allocations.find(line => line.bookingId)?.bookingId, guestBooking!.id)
      assert.equal((await db.query.eventBookings.findFirst({ where: eq(tables.eventBookings.id, guestBooking!.id) }))!.studentId, browserStudent!.id)
      assert.equal((await db.query.eventBookings.findFirst({ where: eq(tables.eventBookings.id, guestBooking!.id) }))!.status, 'confirmed')
      const campBrowserDetail = await (await request(`/api/events/${browserCamp.id}`, {}, stateCookie)).json() as any
      assert.equal(campBrowserDetail.finances.collected, 500)
      assert.equal(campBrowserDetail.bookings[0].balance.outstanding, 9500)
      await expectPdf(`/api/fee-collections/${browserReceipts.campReceiptId}/receipt`, stateCookie)
    }
  } catch (error) {
    writeFileSync('.cache/receipt-http-server-failure.log', logs)
    throw error
  } finally { server.kill(); await new Promise<void>(resolve => { if (server.exitCode !== null) resolve(); else server.once('exit', () => resolve()) }) }
}
