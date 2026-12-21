const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const gearbonus = require('../gearbonus')
const { indexMaster, loadGame, gameBonus, gearTargets } = require('../lib/game')
const { loadKc3, kc3Bonus } = require('../lib/kc3')

const { CONFIG, fromRoot, requirePath, needsExtract } = gearbonus
const missing = ['mainPatched', 'start2', 'kc3Root'].filter(key => !fs.existsSync(fromRoot(CONFIG[key])))

test('requirePath names the CONFIG key of a missing path', () => {
  assert.throws(() => requirePath({
    kc3Root: 'no/such/folder',
  }, 'kc3Root'), /CONFIG\.kc3Root/)
})

test('needsExtract is true when main.patched.js is newer than game.json', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-'))
  const json = path.join(dir, 'game.json')
  const main = path.join(dir, 'main.patched.js')
  fs.writeFileSync(json, '{}')
  fs.writeFileSync(main, '')
  fs.utimesSync(json, new Date(1000), new Date(1000))
  fs.utimesSync(main, new Date(2000), new Date(2000))
  assert.strictEqual(needsExtract(json, main), true)
  fs.utimesSync(json, new Date(3000), new Date(3000))
  assert.strictEqual(needsExtract(json, main), false)
  assert.strictEqual(needsExtract(path.join(dir, 'none.json'), main), true)
})

test('game and KC3Kai give the same bonus for fixed cases', {
  skip: missing.length ? `CONFIG paths not found: ${missing.join(', ')}` : false,
}, () => {
  const start2 = JSON.parse(fs.readFileSync(fromRoot(CONFIG.start2), 'utf8'))
  const master = indexMaster(start2)
  const game = loadGame(fromRoot(CONFIG.mainPatched), master)
  const kc3 = loadKc3(fromRoot(CONFIG.kc3Root), start2)
  const cases = [
    // plain: Houshou with PL101 (bomb)
    [89, [{ id: 586, level: 0 }]],
    // stars: Gloire Kai with 537 +1 and 538 +7
    [970, [{ id: 537, level: 1 }, { id: 538, level: 7 }]],
    // synergy: Gloire Kai with 580 and a surface radar
    [970, [{ id: 580, level: 0 }, { id: 88, level: 0 }]],
  ]
  for (const [shipId, gears] of cases) {
    const shipMst = master.ships.get(shipId)
    assert.deepStrictEqual(kc3Bonus(kc3, shipMst, gears), gameBonus(game, master, shipMst, gears), `ship ${shipId}`)
  }
})

test('game function sources are found, so partner gears are known', {
  skip: missing.length ? `CONFIG paths not found: ${missing.join(', ')}` : false,
}, () => {
  const start2 = JSON.parse(fs.readFileSync(fromRoot(CONFIG.start2), 'utf8'))
  const master = indexMaster(start2)
  const game = loadGame(fromRoot(CONFIG.mainPatched), master)
  const empty = [...game.funcSources].filter(([, source]) => !source).map(([name]) => name)
  assert.deepStrictEqual(empty, [])
  const source = game.funcSources.get('getSlotPL101_V156F_G36APersonalEffect')
  assert.match(source, /^function/)
  assert.ok(gearTargets(game, master).get(580).partners.has(581), 'gear 580 names 581 as partner')
})
