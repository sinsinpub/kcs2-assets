const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const path = require('path')
const { proposeIdEdits, planEdits, remodelSiblings } = require('../lib/patch')

const source = fs.readFileSync(path.join(__dirname, 'fixtures/GearBonus.txt'), 'utf8')

test('proposeIdEdits adds the ship after its sibling in each ids list of the entry', () => {
  const result = proposeIdEdits(source, 9001, 21, 20)
  assert.match(result, /ids: \[10, 20, 21\],/)
  assert.match(result, /ids: \[20, 21, 30\],/)
  // the other entry does not change
  assert.match(result, /"9002": \{\n\t\t\t\tcount: 0,\n\t\t\t\tbyShip: \{\n\t\t\t\t\tids: \[20\],/)
})

test('proposeIdEdits gives null when the sibling is in no ids list of the entry', () => {
  assert.strictEqual(proposeIdEdits(source, 9001, 21, 99), null)
  assert.strictEqual(proposeIdEdits(source, 9999, 21, 20), null)
})

test('planEdits keeps an edit only when verify reports no new fail', () => {
  const fails = [
    {
      gearId: 9001,
      ship: 21,
    },
    {
      gearId: 9002,
      ship: 21,
    },
  ]
  const siblingsOf = () => [
    20,
  ]
  // 9001 fixes ship 21; 9002 fixes it too, but breaks ship 40
  const verify = (gearId, newSource) => ({
    fixed: newSource.includes('21') ? 1 : 0,
    broken: gearId === 9002 ? 1 : 0,
  })
  const result = planEdits(source, fails, siblingsOf, verify)
  assert.deepStrictEqual(result.edits.map(edit => [edit.gearId, edit.ship, edit.sibling]), [
    [9001, 21, 20],
  ])
  assert.match(result.source, /ids: \[10, 20, 21\],/)
  assert.doesNotMatch(result.source, /ids: \[20, 21\],/)
})

test('remodelSiblings lists the remodel chain, closest first, and stops on a loop', () => {
  // 1 -> 2 -> 3 -> 4 -> 3 (Kai Ni A/B loop)
  const ships = new Map([
    [1, { api_id: 1, api_aftershipid: '2' }],
    [2, { api_id: 2, api_aftershipid: '3' }],
    [3, { api_id: 3, api_aftershipid: '4' }],
    [4, { api_id: 4, api_aftershipid: '3' }],
    [9, { api_id: 9, api_aftershipid: '0' }],
  ])
  assert.deepStrictEqual(remodelSiblings(ships, 2), [1, 3, 4])
  assert.deepStrictEqual(remodelSiblings(ships, 9), [])
})
