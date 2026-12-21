/**
 * Run kancolle-replay's own getBonusStats (js/kcEQDATA.js) in a Node vm context.
 */

const fs = require('fs')
const path = require('path')
const vm = require('vm')
const { execFileSync } = require('child_process')

/** Files of the replay clone that the bonus code needs. */
const REPLAY_FILES = {
  eqData: 'js/kcEQDATA.js',
  shipData: 'js/kcSHIPDATA.js',
  bonusJson: 'js/data/mst_slotitem_bonus.json',
  countryJson: 'js/data/country_ctype.json',
}

/** Replay stat name to api stat name. */
const REPLAY_STAT_NAMES = {
  DIVEBOMB: 'baku',
  FP: 'houg',
  TP: 'raig',
  AA: 'tyku',
  AR: 'souk',
  EV: 'kaih',
  ASW: 'tais',
  LOS: 'saku',
  ACC: 'houm',
  RNG: 'leng',
}

/** Error code of a ship that replay SHIPDATA does not have. */
const UNKNOWN_SHIP = 'UNKNOWN_SHIP'

/**
 * @param {number} shipId
 * @returns {Error} error with code UNKNOWN_SHIP
 */
const unknownShipError = shipId => Object.assign(new Error(`ship ${shipId} not in replay SHIPDATA`), {
  code: UNKNOWN_SHIP,
})

/**
 * @param {string} replayRoot absolute path of the clone
 * @returns {boolean} true when the clone has the bonus code
 */
const isReplayReady = replayRoot => fs.existsSync(path.join(replayRoot, REPLAY_FILES.eqData))

/**
 * Make a shallow sparse clone with only js/ when replayRoot does not exist.
 * An existing clone is not changed. A folder without the replay files (a clone that stopped) is an error.
 * @param {string} replayRoot absolute path of the clone
 * @param {string} replayRepo git URL
 * @returns {boolean} true when it cloned
 */
const ensureReplay = (replayRoot, replayRepo) => {
  if (isReplayReady(replayRoot)) {
    return false
  }
  if (fs.existsSync(replayRoot)) {
    throw new Error(`${replayRoot} has no ${REPLAY_FILES.eqData}: delete the folder and run again`)
  }
  console.info(`clone ${replayRepo} (js/ only) -> ${replayRoot}`)
  execFileSync('git', ['clone', '--depth', '1', '--filter=blob:none', '--sparse', replayRepo, replayRoot], {
    stdio: 'inherit',
  })
  execFileSync('git', ['-C', replayRoot, 'sparse-checkout', 'set', 'js'], {
    stdio: 'inherit',
  })
  return true
}

/**
 * @param {string} replayRoot absolute path of the clone
 * @returns {object} vm context with getBonusStats, SHIPDATA and the bonus data
 */
const loadReplay = replayRoot => {
  const context = vm.createContext({
    console,
  })
  for (const key of ['eqData', 'shipData']) {
    const file = path.join(replayRoot, REPLAY_FILES[key])
    vm.runInContext(fs.readFileSync(file, 'utf8'), context, {
      filename: file,
    })
  }
  const readJson = key => JSON.parse(fs.readFileSync(path.join(replayRoot, REPLAY_FILES[key]), 'utf8'))
  // Same as initEQDATA, without XMLHttpRequest.
  const bonusData = vm.runInContext('EQUIPBONUSDATA', context)
  bonusData.bonuses = readJson('bonusJson')
  const countries = readJson('countryJson')
  for (const country in countries) {
    for (const ctype of countries[country]) {
      bonusData.ctypeToCountry[+ctype] = country
    }
  }
  return {
    context,
    getBonusStats: vm.runInContext('getBonusStats', context),
    shipData: vm.runInContext('SHIPDATA', context),
  }
}

/**
 * @param {object} replay from loadReplay
 * @param {object} shipMst ship master data
 * @param {Array<{ id: number, level: number }>} gears
 * @returns {Record<string, number>} only the non-zero stats, api names
 */
const replayBonus = (replay, shipMst, gears) => {
  if (!replay.shipData[shipMst.api_id]) {
    throw unknownShipError(shipMst.api_id)
  }
  const stats = replay.getBonusStats(shipMst.api_id, gears.map(gear => gear.id), gears.map(gear => gear.level))
  const result = {}
  for (const name in stats) {
    const stat = REPLAY_STAT_NAMES[name]
    if (!stat) {
      continue
    }
    result[stat] = stats[name]
  }
  return result
}

module.exports = {
  UNKNOWN_SHIP,
  unknownShipError,
  isReplayReady,
  ensureReplay,
  loadReplay,
  replayBonus,
}
