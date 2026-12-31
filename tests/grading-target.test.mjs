import assert from 'node:assert/strict'
import test from 'node:test'
import { isValidGradingTarget } from '../shared/utils/grading-target.ts'

test('grading targets permit skipped ranks within the current belt system and reject regressions', () => {
  const student = { currentBeltRank: { systemId: 10, order: 2 } }
  assert.equal(isValidGradingTarget(student, { id: 4, systemId: 10, order: 4 }), true)
  assert.equal(isValidGradingTarget(student, { id: 2, systemId: 10, order: 2 }), false)
  assert.equal(isValidGradingTarget(student, { id: 1, systemId: 10, order: 1 }), false)
  assert.equal(isValidGradingTarget(student, { id: 5, systemId: 11, order: 5 }), false)
})

test('students without a current belt can use their program or a general belt system', () => {
  const student = { programId: 7, currentBeltRank: null }
  assert.equal(isValidGradingTarget(student, { id: 1, systemId: 10, order: 1, system: { programId: 7 } }), true)
  assert.equal(isValidGradingTarget(student, { id: 2, systemId: 11, order: 1, system: { programId: 8 } }), false)
  assert.equal(isValidGradingTarget(student, { id: 3, systemId: 12, order: 1, system: { programId: null } }), true)
})
