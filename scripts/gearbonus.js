/**
 * Compare the game's equipment bonuses (main.patched.js) with KC3Kai GearBonus.js.
 *
 * Usage: node gearbonus.js <command> [--gear <id>] [--write]
 *   extract         compute the game bonus of each case and write CONFIG.gameJson
 *   check           compare CONFIG.gameJson with KC3Kai, write CONFIG.progressMd and CONFIG.failsJson
 *   show <gear>     print the game functions, the KC3Kai entry and the fails of one gear
 *   patch           propose safe edits to GearBonus.js (dry run), --write to apply
 *
 * Change the paths in CONFIG. Relative paths start at the repo root.
 */

/** Paths and options. Relative paths start at the repo root. */
const CONFIG = {
  /** Deobfuscated main.js, made by main-decompile.js */
  mainPatched: 'public/main.patched.js',
  /** Master data (clone of https://github.com/Tibowl/api_start2) */
  start2: 'public/api_start2/start2.json',
  /** KC3Kai checkout (https://github.com/KC3Kai/KC3Kai) */
  kc3Root: 'F:/repo/KC3Kai',
  /** GearBonus.js inside kc3Root */
  gearBonusFile: 'src/library/objects/GearBonus.js',
  /** Game bonus of each case, made by "extract" */
  gameJson: 'public/gearbonus/game.json',
  /** Report with a log line for each run */
  progressMd: 'logs/gearbonus/progress.md',
  /** All failed cases of the last full check */
  failsJson: 'logs/gearbonus/fails.json',
  /** Fails printed by "check --gear" and "show" */
  failsShown: 40,
  /** Fails kept as examples in the report table */
  examplesMax: 3,
}

const fs = require('fs')
const path = require('path')
const { STATS, LEVELS, ABYSSAL_ID_FROM, indexMaster, loadGame, gameBonus, gearTargets } = require('./lib/game')
const { loadKc3, kc3Bonus } = require('./lib/kc3')
const { findEntry, commandPatch } = require('./lib/patch')

/** Repo root, the base of the relative CONFIG paths. */
const ROOT = path.resolve(__dirname, '..')

/** Status order in the report. */
const STATUS_ORDER = {
  MISSING: 0,
  MISMATCH: 1,
  EXTRA: 2,
  OK: 3,
}

/**
 * @param {string} configPath path from CONFIG
 * @returns {string} absolute path
 */
const fromRoot = configPath => path.resolve(ROOT, configPath)

/**
 * @param {object} config CONFIG or a part of it
 * @param {string} key key of an input path
 * @returns {string} absolute path that exists
 */
const requirePath = (config, key) => {
  const file = fromRoot(config[key])
  if (!fs.existsSync(file)) {
    throw new Error(`CONFIG.${key}: not found: ${file}`)
  }
  return file
}

/**
 * @param {string} gameJson path of the game JSON
 * @param {string} mainPatched path of main.patched.js
 * @returns {boolean} true when the JSON is missing or older than main.patched.js
 */
const needsExtract = (gameJson, mainPatched) => {
  if (!fs.existsSync(gameJson)) {
    return true
  }
  return fs.statSync(mainPatched).mtimeMs > fs.statSync(gameJson).mtimeMs
}

/**
 * @param {Record<string, number>} stats
 * @returns {string} non-zero stats, for example "houg+1 kaih+2"
 */
const formatStats = stats => STATS.filter(stat => stats[stat]).map(stat => `${stat}${stats[stat] > 0 ? '+' : ''}${stats[stat]}`).join(' ') || '0'

/**
 * @param {Array<{ id: number, level: number }>} gears
 * @returns {string} loadout text, for example "586★10+586★10"
 */
const formatLoadout = gears => gears.map(gear => `${gear.id}★${gear.level}`).join('+')

/**
 * @param {Record<string, number>} stats
 * @returns {Record<string, number>} only the non-zero stats
 */
const compactStats = stats => Object.fromEntries(STATS.filter(stat => stats[stat]).map(stat => [stat, stats[stat]]))

/**
 * Load the inputs that every command needs.
 * @param {{ withGame?: boolean, gearBonusSource?: string }} [options]
 * @returns {{ start2: object, master: object, kc3: object, ships: object[], game?: object }}
 */
const loadContext = (options = {}) => {
  const start2 = JSON.parse(fs.readFileSync(requirePath(CONFIG, 'start2'), 'utf8'))
  const master = indexMaster(start2)
  const kc3 = loadKc3(requirePath(CONFIG, 'kc3Root'), start2, options.gearBonusSource)
  const ships = [...master.ships.values()].filter(ship => ship.api_id < ABYSSAL_ID_FROM && ship.api_stype)
  const ctx = {
    start2,
    master,
    kc3,
    ships,
  }
  if (options.withGame) {
    ctx.game = loadGame(requirePath(CONFIG, 'mainPatched'), master)
  }
  return ctx
}

/**
 * Game cases of one gear: each ship that can equip it, the gear alone and twice at each level,
 * and with each partner gear where the gear alone gives a bonus or the game function names the ship.
 * @param {object} ctx from loadContext with game
 * @param {number} gearId
 * @param {{ funcNames: string[], partners: Set<number> }} target
 * @returns {Array<{ ship: number, gears: Array<{ id: number, level: number }>, stats: Record<string, number> }>}
 */
const extractGear = (ctx, gearId, target) => {
  const { game, kc3, master, ships } = ctx
  const canEquip = (shipId, id) => !!kc3.KC3Master.equip_on_ship(shipId, id)
  const cases = []
  const run = (shipMst, gears) => {
    const stats = compactStats(gameBonus(game, master, shipMst, gears))
    cases.push({
      ship: shipMst.api_id,
      gears,
      stats,
    })
    return Object.keys(stats).length > 0
  }
  for (const shipMst of ships) {
    if (!canEquip(shipMst.api_id, gearId)) {
      continue
    }
    let hasBonus = false
    for (const level of LEVELS) {
      hasBonus = run(shipMst, [{ id: gearId, level }]) || hasBonus
      hasBonus = run(shipMst, [{ id: gearId, level }, { id: gearId, level }]) || hasBonus
    }
    // ponytail: partner cases only where the gear alone gives a bonus, or the ship id is named in the game function;
    // full partner sweep on all ships if a synergy-only bonus is missed.
    const named = target.funcNames.some(name => new RegExp(`\\b${shipMst.api_id}\\b`).test(game.funcSources.get(name) || ''))
    if (!hasBonus && !named) {
      continue
    }
    for (const partnerId of target.partners) {
      if (!canEquip(shipMst.api_id, partnerId)) {
        continue
      }
      for (const level of LEVELS) {
        run(shipMst, [{ id: gearId, level }, { id: partnerId, level }])
      }
    }
  }
  return cases
}

/**
 * @param {object} ctx from loadContext with game
 * @param {number[]|null} onlyGears gear ids, or null for all
 * @returns {{ version: string, gears: Record<string, { funcNames: string[], cases: object[] }> }}
 */
const extractGears = (ctx, onlyGears) => {
  const targets = gearTargets(ctx.game, ctx.master)
  const gearIds = onlyGears || [...targets.keys()].sort((a, b) => a - b)
  const gears = {}
  for (const gearId of gearIds) {
    const target = targets.get(gearId)
    if (!target) {
      console.error(`gear ${gearId} has no game function`)
      continue
    }
    gears[gearId] = {
      funcNames: target.funcNames,
      cases: extractGear(ctx, gearId, target),
    }
  }
  return {
    version: ctx.game.version,
    gears,
  }
}

/**
 * Compare the game cases of one gear with KC3Kai.
 * @param {object} kc3 from loadKc3
 * @param {object} master from indexMaster
 * @param {object[]} cases game cases of the gear
 * @returns {{ cases: number, fails: Array<{ ship: number, gears: object[], gameStats: object, kc3Stats: object }> }}
 */
const checkCases = (kc3, master, cases) => {
  const fails = []
  for (const item of cases) {
    const kc3Stats = compactStats(kc3Bonus(kc3, master.ships.get(item.ship), item.gears))
    if (STATS.some(stat => (item.stats[stat] || 0) !== (kc3Stats[stat] || 0))) {
      fails.push({
        ship: item.ship,
        gears: item.gears,
        gameStats: item.stats,
        kc3Stats,
      })
    }
  }
  return {
    cases: cases.length,
    fails,
  }
}

/**
 * @param {object} kc3 from loadKc3
 * @param {object} gearMst gear master data
 * @param {{ fails: object[] }} result from checkCases
 * @returns {string} OK, MISSING, MISMATCH or EXTRA
 */
const gearStatus = (kc3, gearMst, result) => {
  if (!result.fails.length) {
    return 'OK'
  }
  const defs = kc3.KC3Gear.explicitStatsBonusGears()
  const hasEntry = !!(defs[gearMst.api_id] || defs[`t2_${gearMst.api_type[2]}`] || defs[`t3_${gearMst.api_type[3]}`])
  if (!hasEntry) {
    return 'MISSING'
  }
  const gameAllZero = result.fails.every(fail => !Object.keys(fail.gameStats).length)
  return gameAllZero ? 'EXTRA' : 'MISMATCH'
}

/**
 * Game data for the check: CONFIG.gameJson when it is fresh, else a new extract.
 * @param {object} ctx from loadContext
 * @param {number[]|null} onlyGears gear ids, or null for all
 * @returns {{ version: string, gears: object }}
 */
const gameData = (ctx, onlyGears) => {
  const gameJson = fromRoot(CONFIG.gameJson)
  if (!needsExtract(gameJson, requirePath(CONFIG, 'mainPatched'))) {
    return JSON.parse(fs.readFileSync(gameJson, 'utf8'))
  }
  console.info(`${CONFIG.gameJson} is missing or older than ${CONFIG.mainPatched}: extract again`)
  ctx.game = ctx.game || loadGame(requirePath(CONFIG, 'mainPatched'), ctx.master)
  const data = extractGears(ctx, onlyGears)
  if (!onlyGears) {
    writeJson(gameJson, data)
  }
  return data
}

/**
 * @param {string} file
 * @param {object} data
 * @param {boolean} [isPretty] 2-space indent, for reports that people read
 */
const writeJson = (file, data, isPretty = false) => {
  fs.mkdirSync(path.dirname(file), {
    recursive: true,
  })
  fs.writeFileSync(file, isPretty ? `${JSON.stringify(data, null, 2)}\n` : JSON.stringify(data))
}

/**
 * Check gears and return one row for each.
 * @param {object} ctx from loadContext
 * @param {{ version: string, gears: object }} data from gameData
 * @param {number[]|null} onlyGears gear ids, or null for all
 * @returns {object[]} rows: gearId, name, status, cases, fails
 */
const checkGears = (ctx, data, onlyGears) => {
  const gearIds = onlyGears || Object.keys(data.gears).map(Number)
  const rows = []
  for (const gearId of gearIds) {
    const entry = data.gears[gearId]
    if (!entry) {
      console.error(`gear ${gearId} is not in the game data`)
      continue
    }
    const gearMst = ctx.master.gears.get(gearId)
    const result = checkCases(ctx.kc3, ctx.master, entry.cases)
    rows.push({
      gearId,
      name: gearMst.api_name,
      status: gearStatus(ctx.kc3, gearMst, result),
      ...result,
    })
  }
  return rows
}

/**
 * @param {object[]} rows from checkGears
 * @returns {Record<string, number>} count of each status
 */
const countStatus = rows => {
  const counts = {}
  rows.forEach(row => {
    counts[row.status] = (counts[row.status] || 0) + 1
  })
  return counts
}

/**
 * @param {object} master from indexMaster
 * @param {object} fail one fail of checkCases
 * @returns {string} one report line
 */
const formatFail = (master, fail) => {
  const name = (master.ships.get(fail.ship) || {}).api_name
  return `${fail.ship} ${name} [${formatLoadout(fail.gears)}]: game ${formatStats(fail.gameStats)} / kc3 ${formatStats(fail.kc3Stats)}`
}

/**
 * Write CONFIG.progressMd (and CONFIG.failsJson for a full run). The log of an earlier file is kept.
 * @param {object} master from indexMaster
 * @param {string} version game version
 * @param {object[]} rows from checkGears
 * @param {boolean} isPartial true when only some gears ran
 */
const writeReport = (master, version, rows, isPartial) => {
  const file = fromRoot(CONFIG.progressMd)
  const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
  const oldLog = (old.split('\n## Log\n')[1] || '').trim()
  const counts = countStatus(rows)
  const countText = Object.keys(STATUS_ORDER).map(status => `${status} ${counts[status] || 0}`).join(', ')
  const partialText = isPartial ? ` (partial: ${rows.map(row => row.gearId).join(', ')})` : ''
  const logLine = `- ${new Date().toISOString()} main.js ${version}${partialText}: ${countText}`
  fs.mkdirSync(path.dirname(file), {
    recursive: true,
  })
  if (isPartial) {
    // A partial run only adds a log line.
    const text = old ? old.replace(/\n## Log\n[\s\S]*$/, `\n## Log\n\n${oldLog}\n${logLine}\n`) : `# GearBonus check\n\n## Log\n\n${logLine}\n`
    fs.writeFileSync(file, text)
    return
  }
  rows.sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.gearId - b.gearId)
  const lines = [
    '# GearBonus check',
    '',
    `Game: main.js ${version}. KC3Kai: \`${CONFIG.gearBonusFile}\`. Generated by \`scripts/gearbonus.js check\`.`,
    '',
    `Summary: ${countText} (${rows.length} gear).`,
    '',
    'Cases: each ship that can equip the gear; the gear alone and ×2 at ★0 and ★10; with each partner gear that the game function names.',
    'Values: game / KC3Kai bonus totals.',
    '',
    '| Gear | Name | Status | Cases | Fails | Examples |',
    '|---|---|---|---|---|---|',
  ]
  for (const row of rows) {
    const examples = row.fails.slice(0, CONFIG.examplesMax).map(fail => formatFail(master, fail)).join('<br>')
    lines.push(`| ${row.gearId} | ${row.name} | ${row.status} | ${row.cases} | ${row.fails.length} | ${examples} |`)
  }
  lines.push('', '## Log', '', oldLog, logLine, '')
  fs.writeFileSync(file, lines.filter((line, index) => line !== '' || lines[index - 1] !== '').join('\n'))
  const failsDump = {}
  for (const row of rows.filter(item => item.fails.length)) {
    failsDump[row.gearId] = row.fails.map(fail => ({
      ship: fail.ship,
      loadout: formatLoadout(fail.gears),
      game: formatStats(fail.gameStats),
      kc3: formatStats(fail.kc3Stats),
    }))
  }
  writeJson(fromRoot(CONFIG.failsJson), failsDump, true)
}

// ---------------------------------------------------------------- commands

/**
 * @param {number[]|null} onlyGears
 */
const commandExtract = onlyGears => {
  const ctx = loadContext({
    withGame: true,
  })
  const data = extractGears(ctx, onlyGears)
  const caseCount = Object.values(data.gears).reduce((sum, gear) => sum + gear.cases.length, 0)
  if (onlyGears) {
    console.info(JSON.stringify(data.gears, null, 1).slice(0, 4000))
    return
  }
  writeJson(fromRoot(CONFIG.gameJson), data)
  console.info(`main.js ${data.version}: ${Object.keys(data.gears).length} gear, ${caseCount} cases -> ${CONFIG.gameJson}`)
}

/**
 * @param {number[]|null} onlyGears
 */
const commandCheck = onlyGears => {
  const startTime = Date.now()
  const ctx = loadContext()
  const data = gameData(ctx, onlyGears)
  const rows = checkGears(ctx, data, onlyGears)
  if (onlyGears) {
    for (const row of rows) {
      console.info(`[${row.status}] ${row.gearId} ${row.name}: ${row.fails.length}/${row.cases} fails`)
      row.fails.slice(0, CONFIG.failsShown).forEach(fail => console.info(`  ${formatFail(ctx.master, fail)}`))
    }
  }
  writeReport(ctx.master, data.version, rows, !!onlyGears)
  const seconds = ((Date.now() - startTime) / 1000).toFixed(1)
  console.info(`main.js ${data.version}: ${rows.length} gear in ${seconds} s`, JSON.stringify(countStatus(rows)))
}

/**
 * @param {number} gearId
 */
const commandShow = gearId => {
  const ctx = loadContext({
    withGame: true,
  })
  const target = gearTargets(ctx.game, ctx.master).get(gearId)
  const gearMst = ctx.master.gears.get(gearId)
  console.info(`=== gear ${gearId} ${gearMst ? gearMst.api_name : '?'} type ${gearMst ? JSON.stringify(gearMst.api_type) : '?'}`)
  for (const name of target ? target.funcNames : []) {
    console.info(`--- game ${name}\n${ctx.game.funcSources.get(name)}\n`)
  }
  const source = fs.readFileSync(path.join(requirePath(CONFIG, 'kc3Root'), CONFIG.gearBonusFile), 'utf8')
  const entry = findEntry(source, gearId)
  console.info(entry ? `--- kc3 lines ${entry.start}-${entry.end}` : '--- kc3: no entry')
  if (entry) {
    entry.lines.forEach((line, index) => console.info(`${entry.start + index}: ${line}`))
  }
  if (!target) {
    return
  }
  const cases = extractGear(ctx, gearId, target)
  const result = checkCases(ctx.kc3, ctx.master, cases)
  console.info(`--- fails ${result.fails.length}/${result.cases}`)
  result.fails.slice(0, CONFIG.failsShown).forEach(fail => console.info(`  ${formatFail(ctx.master, fail)}`))
}

/**
 * @param {string[]} args command line arguments
 * @returns {number[]|null} gear ids of --gear, or null
 */
const gearArgs = args => {
  const index = args.indexOf('--gear')
  if (index < 0) {
    return null
  }
  return args[index + 1].split(',').map(Number)
}

/** Parse the command line and run a command. */
const main = () => {
  const args = process.argv.slice(2)
  const command = args[0]
  if (command === 'extract') {
    commandExtract(gearArgs(args))
    return
  }
  if (command === 'check') {
    commandCheck(gearArgs(args))
    return
  }
  if (command === 'show' && args[1]) {
    commandShow(Number(args[1]))
    return
  }
  if (command === 'patch') {
    commandPatch(module.exports, args.includes('--write'))
    return
  }
  console.error('Usage: node gearbonus.js extract|check [--gear <id>[,<id>]] | show <gear> | patch [--write]')
  process.exitCode = 1
}

module.exports = {
  CONFIG,
  fromRoot,
  requirePath,
  needsExtract,
  loadContext,
  gameData,
  checkGears,
  checkCases,
  formatFail,
  formatStats,
  formatLoadout,
  writeJson,
}

if (require.main === module) {
  try {
    main()
  } catch (err) {
    console.error(`gearbonus: ${err.message}`)
    process.exitCode = 1
  }
}
