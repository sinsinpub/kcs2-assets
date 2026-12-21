/**
 * KC3Kai side: load GearBonus.js and its dependencies in a vm and compute the bonus of a loadout.
 */

const fs = require('fs')
const path = require('path')
const vm = require('vm')
const { STATS } = require('./game')

/** @type {Record<string, string>} game stat name -> KC3Kai api name, where they differ */
const KC3_STAT_NAMES = {
  kaih: 'houk',
}

/**
 * Small jQuery.extend (shallow and deep), the only jQuery part that the loaded KC3Kai files use.
 * @param {...*} args [deep], target, ...sources
 * @returns {object} target
 */
const jqueryExtend = (...args) => {
  const deep = typeof args[0] === 'boolean' ? args.shift() : false
  const target = args.shift() || {}
  const isPlain = value => Object.prototype.toString.call(value) === '[object Object]'
  for (const source of args) {
    if (!source) {
      continue
    }
    for (const key of Object.keys(source)) {
      const value = source[key]
      if (value === undefined) {
        continue
      }
      if (deep && Array.isArray(value)) {
        target[key] = jqueryExtend(true, Array.isArray(target[key]) ? target[key] : [], value)
        continue
      }
      if (deep && isPlain(value)) {
        target[key] = jqueryExtend(true, isPlain(target[key]) ? target[key] : {}, value)
        continue
      }
      target[key] = value
    }
  }
  return target
}

/**
 * Small jQuery.each: arrays give (index, value), objects give (key, value). A false return stops the loop.
 * @param {Array|object} collection
 * @param {Function} callback
 * @returns {Array|object} collection
 */
const jqueryEach = (collection, callback) => {
  const keys = Array.isArray(collection) ? collection.map((_, index) => index) : Object.keys(collection || {})
  for (const key of keys) {
    if (callback.call(collection[key], key, collection[key]) === false) {
      break
    }
  }
  return collection
}

/**
 * Load KC3Kai's master, remodel and gear bonus code.
 * @param {string} kc3Root
 * @param {object} start2 api_start2 api_data
 * @param {string} [gearBonusSource] text to use in place of src/library/objects/GearBonus.js
 * @returns {object} vm context with KC3Master, RemodelDb, KC3Gear, KC3Meta
 */
const loadKc3 = (kc3Root, start2, gearBonusSource) => {
  // KC3Kai adds methods to Storage.prototype, and keeps caches in localStorage.
  class Storage {}
  const context = {
    console,
    Storage,
    Element: class Element {},
    ConfigManager: {
      info_salt: false,
      salt_list: [],
    },
    $: {
      extend: jqueryExtend,
      each: jqueryEach,
    },
    localStorage: new Storage(),
    navigator: {
      language: 'en',
      appVersion: 'Chrome/140.0',
      userAgent: 'Chrome/140.0',
    },
    // global.js adds an analytics script tag on load.
    document: {
      createElement: () => ({}),
      getElementsByTagName: () => [
        {
          parentNode: {
            insertBefore: () => {},
          },
        },
      ],
    },
  }
  context.window = context
  context.self = context
  vm.createContext(context)
  const files = [
    'src/assets/js/global.js',
    'src/library/helpers/KanColleHelpers.js',
    'src/library/modules/Master.js',
    'src/library/modules/RemodelDb.js',
    'src/library/objects/Gear.js',
    'src/library/objects/GearBonus.js',
  ]
  for (const file of files) {
    const isGearBonus = file.endsWith('GearBonus.js') && gearBonusSource !== undefined
    const source = isGearBonus ? gearBonusSource : fs.readFileSync(path.join(kc3Root, file), 'utf8')
    vm.runInContext(source, context, {
      filename: file,
    })
  }
  // KC3Meta is large (i18n); the bonus code only needs AF checks and country names.
  vm.runInContext(fs.readFileSync(path.join(kc3Root, 'src/library/modules/Meta.js'), 'utf8'), context, {
    filename: 'Meta.js',
  })
  context.KC3Master.init(start2)
  context.RemodelDb.init(start2)
  return context
}

/**
 * @param {object} kc3 context from loadKc3
 * @param {object} shipMst
 * @param {Array<{ id: number, level: number }>} gears
 * @returns {Record<string, number>}
 */
const kc3Bonus = (kc3, shipMst, gears) => {
  const ship = {
    masterId: shipMst.api_id,
    master: () => kc3.KC3Master.ship(shipMst.api_id),
  }
  const gearObjs = gears.map((gear, index) => new kc3.KC3Gear({
    api_id: index + 1,
    api_slotitem_id: gear.id,
    api_level: gear.level,
    api_locked: 0,
  }))
  // KC3Kai changes the table in place: accumulate once, then restore the synergy flags
  // (the only state that the total function changes) before each stat.
  const bonusDefs = kc3.KC3Gear.explicitStatsBonusGears()
  gearObjs.forEach(gear => kc3.KC3Gear.accumulateShipBonusGear(bonusDefs, gear))
  const synergyGears = {
    ...bonusDefs.synergyGears,
  }
  const result = {}
  for (const stat of STATS) {
    bonusDefs.synergyGears = {
      ...synergyGears,
    }
    result[stat] = kc3.KC3Gear.equipmentTotalStatsOnShipBonus(bonusDefs, ship, KC3_STAT_NAMES[stat] || stat)
  }
  return result
}

module.exports = {
  loadKc3,
  kc3Bonus,
}
