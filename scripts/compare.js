/**
 * Compare the equipment bonuses of two sources on the game cases.
 *
 * Usage: node compare.js [--origin <source>] [--target <source>] [--gear <id>[,<id>]]
 *   Sources: game (main.js cases of gearbonus extract), kc3 (KC3Kai GearBonus.js),
 *   replay (kancolle-replay mst_slotitem_bonus.json). Default: --origin game --target replay.
 *   --gear prints the fails of these gears and writes no report.
 *
 * Change the paths in CONFIG. Relative paths start at the repo root.
 * kc3Root, start2 and gameJson come from the CONFIG of gearbonus.js.
 */

/** Paths and options. Relative paths start at the repo root. */
const CONFIG = {
  /** kancolle-replay clone. Made (js/ only) when it does not exist. */
  replayRoot: 'public/kancolle-replay',
  /** Repo to clone into replayRoot */
  replayRepo: 'https://github.com/KC3Kai/kancolle-replay.git',
  /** Folder of the reports: <origin>-vs-<target>.md and .fails.json */
  outDir: 'logs/compare',
  /** Fails printed by --gear */
  failsShown: 40,
  /** Fails kept as examples in the report table */
  examplesMax: 3,
}

const fs = require('fs')
const path = require('path')
const { STATS } = require('./lib/game')
const { kc3Bonus } = require('./lib/kc3')
const { UNKNOWN_SHIP, isReplayReady, ensureReplay, loadReplay, replayBonus } = require('./lib/replay')
const gearbonus = require('./gearbonus')

const { fromRoot, loadContext, gameData, formatStats, formatLoadout, writeJson } = gearbonus

/** Source names that --origin and --target accept. */
const SOURCES = [
  'game',
  'kc3',
  'replay',
]

/**
 * @param {string[]} args command line arguments
 * @returns {{ origin: string, target: string, gears: number[]|null }}
 */
const parseArgs = args => {
  const valueOf = (flag, fallback) => {
    const index = args.indexOf(flag)
    if (index < 0) {
      return fallback
    }
    const value = args[index + 1]
    if (!value || value.startsWith('--')) {
      throw new Error(`${flag} needs a value`)
    }
    return value
  }
  const origin = valueOf('--origin', 'game')
  const target = valueOf('--target', 'replay')
  for (const [flag, value] of [['--origin', origin], ['--target', target]]) {
    if (!SOURCES.includes(value)) {
      throw new Error(`${flag} must be one of ${SOURCES.join(', ')}: ${value}`)
    }
  }
  if (origin === target) {
    throw new Error(`--origin and --target must differ: ${origin}`)
  }
  const gearText = valueOf('--gear', null)
  return {
    origin,
    target,
    gears: gearText ? gearText.split(',').map(Number) : null,
  }
}

/**
 * Load the replay clone (clone it first when it does not exist).
 * @param {object} ctx from loadContext
 * @returns {object} from loadReplay
 */
const replayOf = ctx => {
  if (!ctx.replay) {
    const root = fromRoot(CONFIG.replayRoot)
    ensureReplay(root, CONFIG.replayRepo)
    ctx.replay = loadReplay(root)
  }
  return ctx.replay
}

/**
 * @param {object} ctx from loadContext
 * @param {string[]} names source names
 * @returns {Record<string, (shipMst: object, gears: object[], item: object) => Record<string, number>>}
 */
const makeSources = (ctx, names) => {
  const all = {
    game: () => (shipMst, gears, item) => item.stats,
    kc3: () => (shipMst, gears) => kc3Bonus(ctx.kc3, shipMst, gears),
    replay: () => {
      const replay = replayOf(ctx)
      return (shipMst, gears) => replayBonus(replay, shipMst, gears)
    },
  }
  return Object.fromEntries(names.map(name => [name, all[name]()]))
}

/**
 * Compare two sources on each case. A ship that a source does not know skips the case.
 * Other errors are thrown.
 * @param {object} master from indexMaster
 * @param {Array<{ ship: number, gears: object[], stats: object }>} cases
 * @param {Function} originFn source function
 * @param {Function} targetFn source function
 * @returns {{ cases: number, skipped: number, fails: Array<{ ship: number, gears: object[], origin: object, target: object }> }}
 */
const compareCases = (master, cases, originFn, targetFn) => {
  const fails = []
  let skipped = 0
  for (const item of cases) {
    const shipMst = master.ships.get(item.ship)
    let origin = null
    let target = null
    try {
      origin = originFn(shipMst, item.gears, item)
      target = targetFn(shipMst, item.gears, item)
    } catch (err) {
      if (err.code !== UNKNOWN_SHIP) {
        throw err
      }
      skipped++
      continue
    }
    if (STATS.every(stat => (origin[stat] || 0) === (target[stat] || 0))) {
      continue
    }
    fails.push({
      ship: item.ship,
      gears: item.gears,
      origin,
      target,
    })
  }
  return {
    cases: cases.length,
    skipped,
    fails,
  }
}

/**
 * @param {object} ctx from loadContext
 * @param {number} shipId
 * @returns {string} English name from replay SHIPDATA when the clone exists, else the game name
 */
const shipName = (ctx, shipId) => {
  const replayShip = ctx.replay && ctx.replay.shipData[shipId]
  if (replayShip) {
    return replayShip.name
  }
  return (ctx.master.ships.get(shipId) || {}).api_name
}

/**
 * @param {object} ctx from loadContext
 * @param {{ origin: string, target: string }} args
 * @param {object} fail one fail of compareCases
 * @returns {string} one report line
 */
const formatFail = (ctx, args, fail) => `${fail.ship} ${shipName(ctx, fail.ship)} [${formatLoadout(fail.gears)}]: ${args.origin} ${formatStats(fail.origin)} / ${args.target} ${formatStats(fail.target)}`

/**
 * Write <origin>-vs-<target>.md and .fails.json in CONFIG.outDir.
 * @param {object} ctx from loadContext
 * @param {{ origin: string, target: string }} args
 * @param {string} version game version
 * @param {object[]} rows one row for each gear
 * @returns {string} report path, from the repo root
 */
const writeReport = (ctx, args, version, rows) => {
  const name = `${args.origin}-vs-${args.target}`
  const dir = fromRoot(CONFIG.outDir)
  fs.mkdirSync(dir, {
    recursive: true,
  })
  const failRows = rows.filter(row => row.fails.length)
  const caseCount = rows.reduce((sum, row) => sum + row.cases, 0)
  const skipCount = rows.reduce((sum, row) => sum + row.skipped, 0)
  const failCount = failRows.reduce((sum, row) => sum + row.fails.length, 0)
  const lines = [
    `# Bonus compare: ${args.origin} vs ${args.target}`,
    '',
    `Game: main.js ${version}. Generated by \`scripts/compare.js\` on ${new Date().toISOString()}.`,
    '',
    `Summary: OK ${rows.length - failRows.length}, MISMATCH ${failRows.length} (${rows.length} gear). Cases ${caseCount}, fails ${failCount}, skipped ${skipCount} (a source does not know the ship).`,
    '',
    'Cases: the game cases of `gearbonus extract`.',
    `Values: ${args.origin} / ${args.target} bonus totals.`,
    '',
    '| Gear | Name | Cases | Skipped | Fails | Examples |',
    '|---|---|---|---|---|---|',
  ]
  for (const row of failRows) {
    const examples = row.fails.slice(0, CONFIG.examplesMax).map(fail => formatFail(ctx, args, fail)).join('<br>')
    lines.push(`| ${row.gearId} | ${row.name} | ${row.cases} | ${row.skipped} | ${row.fails.length} | ${examples} |`)
  }
  lines.push('')
  fs.writeFileSync(path.join(dir, `${name}.md`), lines.join('\n'))
  const failsDump = {}
  for (const row of failRows) {
    failsDump[row.gearId] = row.fails.map(fail => ({
      ship: fail.ship,
      loadout: formatLoadout(fail.gears),
      [args.origin]: formatStats(fail.origin),
      [args.target]: formatStats(fail.target),
    }))
  }
  writeJson(path.join(dir, `${name}.fails.json`), failsDump, true)
  return `${CONFIG.outDir}/${name}.md`
}

/** Parse the command line and run the compare. */
const main = () => {
  const startTime = Date.now()
  const args = parseArgs(process.argv.slice(2))
  const ctx = loadContext()
  const data = gameData(ctx, args.gears)
  const sources = makeSources(ctx, [args.origin, args.target])
  if (isReplayReady(fromRoot(CONFIG.replayRoot))) {
    // Only for the English ship names in the report.
    replayOf(ctx)
  }
  const gearIds = args.gears || Object.keys(data.gears).map(Number)
  const rows = []
  for (const gearId of gearIds) {
    const entry = data.gears[gearId]
    if (!entry) {
      console.error(`gear ${gearId} is not in the game data`)
      continue
    }
    rows.push({
      gearId,
      name: ctx.master.gears.get(gearId).api_name,
      ...compareCases(ctx.master, entry.cases, sources[args.origin], sources[args.target]),
    })
  }
  const failRows = rows.filter(row => row.fails.length)
  const seconds = ((Date.now() - startTime) / 1000).toFixed(1)
  const summary = `main.js ${data.version}, ${args.origin} vs ${args.target}: ${rows.length} gear in ${seconds} s, OK ${rows.length - failRows.length}, MISMATCH ${failRows.length}`
  if (args.gears) {
    for (const row of rows) {
      console.info(`[${row.fails.length ? 'MISMATCH' : 'OK'}] ${row.gearId} ${row.name}: ${row.fails.length}/${row.cases} fails, ${row.skipped} skipped`)
      row.fails.slice(0, CONFIG.failsShown).forEach(fail => console.info(`  ${formatFail(ctx, args, fail)}`))
    }
    console.info(summary)
    return
  }
  const file = writeReport(ctx, args, data.version, rows)
  console.info(`${summary} -> ${file}`)
}

module.exports = {
  CONFIG,
  parseArgs,
  makeSources,
  compareCases,
}

if (require.main === module) {
  try {
    main()
  } catch (err) {
    console.error(`compare: ${err.message}`)
    process.exitCode = 1
  }
}
