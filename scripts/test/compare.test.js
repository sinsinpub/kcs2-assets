const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { CONFIG, fromRoot, loadContext } = require('../gearbonus')
const { STATS, indexMaster, gameBonus } = require('../lib/game')
const { ensureReplay, loadReplay, replayBonus, unknownShipError } = require('../lib/replay')
const { CONFIG: COMPARE_CONFIG, parseArgs, compareCases, makeSources } = require('../compare')

/** Path of the kancolle-replay clone, as compare.js uses it. */
const REPLAY_ROOT = fromRoot(COMPARE_CONFIG.replayRoot)

/** Input paths that are not on this machine. */
const missing = [
  fromRoot(CONFIG.start2),
  REPLAY_ROOT,
].filter(file => !fs.existsSync(file))

/** Skip option for tests that need real data. */
const realData = {
  skip: missing.length ? `not found: ${missing.join(', ')}` : false,
}

/** Yuudachi Kai Ni with 517★0 + 450★8 + 366★4. */
const YUUDACHI_CASE = [
  144,
  [
    {
      id: 517,
      level: 0,
    },
    {
      id: 450,
      level: 8,
    },
    {
      id: 366,
      level: 4,
    },
  ],
]

/**
 * @returns {{ master: object, replay: object }}
 */
const loadReal = () => {
  const start2 = JSON.parse(fs.readFileSync(fromRoot(CONFIG.start2), 'utf8'))
  return {
    master: indexMaster(start2),
    replay: loadReplay(REPLAY_ROOT),
  }
}

test('replayBonus maps stat names', realData, () => {
  const { master, replay } = loadReal()
  const [shipId, gears] = YUUDACHI_CASE
  const stats = replayBonus(replay, master.ships.get(shipId), gears)
  assert.ok(Object.keys(stats).length > 0, 'no bonus')
  Object.keys(stats).forEach(stat => assert.ok(STATS.includes(stat), `unknown stat ${stat}`))
})

test('parseArgs defaults to game vs replay', () => {
  assert.deepStrictEqual(parseArgs([]), {
    origin: 'game',
    target: 'replay',
    gears: null,
  })
  assert.deepStrictEqual(parseArgs(['--origin', 'kc3', '--gear', '517,450']), {
    origin: 'kc3',
    target: 'replay',
    gears: [
      517,
      450,
    ],
  })
})

test('parseArgs rejects bad input', () => {
  assert.throws(() => parseArgs(['--origin', 'kc3', '--target', 'kc3']), /differ/)
  assert.throws(() => parseArgs(['--target', 'foo']), /--target/)
  assert.throws(() => parseArgs(['--gear']), /--gear/)
})

test('compareCases counts fails and skips', () => {
  const cases = [1, 2, 3].map(ship => ({
    ship,
    gears: [],
    stats: {},
  }))
  const targets = {
    1: () => ({
      houg: 1,
    }),
    2: () => ({}),
    3: () => {
      throw unknownShipError(3)
    },
  }
  const master = {
    ships: new Map(cases.map(item => [item.ship, {
      api_id: item.ship,
    }])),
  }
  const result = compareCases(master, cases, () => ({
    houg: 1,
  }), shipMst => targets[shipMst.api_id]())
  assert.strictEqual(result.cases, 3)
  assert.strictEqual(result.skipped, 1)
  assert.strictEqual(result.fails.length, 1)
  assert.strictEqual(result.fails[0].ship, 2)
})

test('compareCases throws an error that is not an unknown ship', () => {
  const master = {
    ships: new Map([[1, {
      api_id: 1,
    }]]),
  }
  const cases = [
    {
      ship: 1,
      gears: [],
      stats: {},
    },
  ]
  assert.throws(() => compareCases(master, cases, () => ({}), () => {
    throw new TypeError('bug in a source')
  }), /bug in a source/)
})

test('ensureReplay refuses a folder without the replay files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'replay-'))
  assert.throws(() => ensureReplay(dir, 'no-repo'), /delete/)
})

test('game vs kc3 gives no fail for Yuudachi Kai Ni with 517★0 + 450★8 + 366★4', {
  skip: fs.existsSync(fromRoot(CONFIG.kc3Root)) && fs.existsSync(fromRoot(CONFIG.mainPatched)) ? false : 'kc3Root or mainPatched not found',
}, () => {
  const ctx = loadContext({
    withGame: true,
  })
  const [shipId, gears] = YUUDACHI_CASE
  const shipMst = ctx.master.ships.get(shipId)
  const item = {
    ship: shipId,
    gears,
    stats: gameBonus(ctx.game, ctx.master, shipMst, gears),
  }
  const sources = makeSources(ctx, ['game', 'kc3'])
  const result = compareCases(ctx.master, [item], sources.game, sources.kc3)
  assert.deepStrictEqual(result.fails, [])
})

test('replayBonus maps DIVEBOMB to baku', realData, () => {
  const { master, replay } = loadReal()
  // I-401 with 523★0: the game gives baku+2
  const stats = replayBonus(replay, master.ships.get(155), [
    {
      id: 523,
      level: 0,
    },
  ])
  assert.strictEqual(stats.baku, 2)
})

test('replayBonus throws for a ship that replay does not know', realData, () => {
  const { replay } = loadReal()
  assert.throws(() => replayBonus(replay, {
    api_id: 99999,
  }, YUUDACHI_CASE[1]), /not in replay SHIPDATA/)
})
