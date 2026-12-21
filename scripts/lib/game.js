/**
 * Game side: load SlotItemEffectUtil from main.patched.js and compute the bonus of a loadout.
 */

const fs = require('fs')
const vm = require('vm')
const { parse } = require('@babel/parser')
const traverse = require('@babel/traverse').default
const generate = require('@babel/generator').default
const t = require('@babel/types')

/** @type {string[]} stats compared on both sides (the game model has no soku) */
const STATS = [
  'houg',
  'raig',
  'tyku',
  'souk',
  'kaih',
  'tais',
  'saku',
  'houm',
  'leng',
  'baku',
]

/** @type {number[]} improvement levels tested */
const LEVELS = [
  0,
  10,
]

/** @type {number} first abyssal id for ships and gear */
const ABYSSAL_ID_FROM = 1501

/**
 * @param {object} data api_start2 api_data
 * @returns {{ ships: Map<number, object>, gears: Map<number, object> }}
 */
const indexMaster = data => ({
  ships: new Map(data.api_mst_ship.map(ship => [ship.api_id, ship])),
  gears: new Map(data.api_mst_slotitem.map(gear => [gear.api_id, gear])),
})

/**
 * Source of a function that a module assigns as `<alias>.<name> = function (...) { ... }`.
 * @param {Map<number, string>} codeById webpack module id -> generated code
 * @param {string} name function name
 * @returns {string} function source, or '' when not found
 */
const findFunction = (codeById, name) => {
  const marker = `.${name} = function`
  for (const code of codeById.values()) {
    const at = code.indexOf(marker)
    if (at < 0) {
      continue
    }
    const start = at + marker.length - 'function'.length
    // ponytail: plain brace count, wrong if a string in the function holds "{" or "}"; parse the module if that happens.
    let depth = 0
    for (let index = code.indexOf('{', start); index < code.length; index++) {
      if (code[index] === '{') {
        depth++
        continue
      }
      if (code[index] !== '}') {
        continue
      }
      depth--
      if (!depth) {
        return code.slice(start, index + 1)
      }
    }
  }
  return ''
}

/**
 * Load the game's SlotItemEffectUtil and its dependencies from main.patched.js.
 * @param {string} mainFile
 * @param {{ gears: Map<number, object> }} master
 * @returns {{ getSlotitemEffect: Function, version: string, entries: Array<{ funcName: string, gearIds: number[], typeIds: number[] }>, funcSources: Map<string, string> }}
 */
const loadGame = (mainFile, master) => {
  const source = fs.readFileSync(mainFile, 'utf8')
  const version = (source.match(/main\.js (\S+)/) || [])[1] || 'unknown'
  const ast = parse(source, {
    sourceType: 'script',
  })
  let table = null
  traverse(ast, {
    ObjectExpression(objectPath) {
      const props = objectPath.node.properties
      if (props.length < 100 || !props.every(prop => t.isObjectMethod(prop) && t.isNumericLiteral(prop.key))) {
        return
      }
      table = objectPath.node
      objectPath.stop()
    },
  })
  if (!table) {
    throw new Error('webpack module table not found')
  }
  const codeById = new Map()
  for (const prop of table.properties) {
    codeById.set(prop.key.value, generate(t.functionExpression(null, prop.params, prop.body)).code)
  }
  const findByExport = name => [...codeById.entries()].find(([, code]) => code.includes(`.${name} = void 0`))
  const utilEntry = findByExport('SlotItemEffectUtil')
  if (!utilEntry) {
    throw new Error('SlotItemEffectUtil not found')
  }

  // The master-data module is the one used as `<alias>.default.model.slot.getMst`.
  const requireIds = code => {
    const vars = new Map()
    for (const match of code.matchAll(/(_\w+) = (?:_\w+\()?_\w+\((\d+)\)\)?[,;]/g)) {
      vars.set(match[1], Number(match[2]))
    }
    return vars
  }
  const stubIds = new Set()
  const closure = new Set()
  const queue = [
    utilEntry[0],
  ]
  while (queue.length) {
    const id = queue.pop()
    if (closure.has(id) || stubIds.has(id)) {
      continue
    }
    closure.add(id)
    const code = codeById.get(id)
    const vars = requireIds(code)
    for (const match of code.matchAll(/(_\w+)\.default\.model\./g)) {
      if (vars.has(match[1])) {
        stubIds.add(vars.get(match[1]))
      }
    }
    const reqName = (code.match(/^function \((?:\w+, ){2}(\w+)\)/) || [])[1]
    if (!reqName) {
      continue
    }
    for (const match of code.matchAll(new RegExp(`\\b${reqName}\\((\\d+)\\)`, 'g'))) {
      const reqId = Number(match[1])
      if (!stubIds.has(reqId)) {
        queue.push(reqId)
      }
    }
  }
  if (closure.size > 500) {
    throw new Error(`closure too large (${closure.size}), stub detection failed`)
  }

  const strict = (name, obj) => new Proxy(obj, {
    get(target, key) {
      if (typeof key === 'symbol' || key in target || key === 'then' || key === 'toJSON') {
        return target[key]
      }
      throw new Error(`[game stub] ${name}.${String(key)} is not provided`)
    },
  })
  const getMst = id => {
    const gear = master.gears.get(Number(id))
    return strict(`slotMst(${id})`, {
      equipType: gear.api_type[2],
      houg: gear.api_houg,
      raisou: gear.api_raig,
      taiku: gear.api_tyku,
      soukou: gear.api_souk,
      kaihi: gear.api_houk,
      taisen: gear.api_tais,
      sakuteki: gear.api_saku,
      meichu: gear.api_houm,
      baku: gear.api_baku,
      leng: gear.api_leng,
    })
  }
  const masterStub = {
    __esModule: true,
    default: {
      model: {
        slot: {
          getMst,
        },
      },
    },
  }
  const tableCode = `({${[...closure].map(id => `${id}: ${codeById.get(id)}`).join(',\n')}})`
  const modules = vm.runInNewContext(tableCode, {
    console,
    defineModule: () => {},
  })
  const cache = new Map()
  const webpackRequire = id => {
    if (stubIds.has(id)) {
      return masterStub
    }
    if (cache.has(id)) {
      return cache.get(id).exports
    }
    if (!modules[id]) {
      throw new Error(`[game] module ${id} not loaded`)
    }
    const mod = {
      exports: {},
    }
    cache.set(id, mod)
    modules[id].call(mod.exports, mod, mod.exports, webpackRequire)
    return mod.exports
  }
  const util = webpackRequire(utilEntry[0]).SlotItemEffectUtil

  // Which gear ids / types each per-gear function handles, and its source (for partners).
  const utilCode = codeById.get(utilEntry[0])
  const entries = []
  for (const match of utilCode.matchAll(/'isExecute': ([^\n]+),\s*'execFunc': _\w+\.(\w+)/g)) {
    entries.push({
      funcName: match[2],
      gearIds: [...match[1].matchAll(/get_slotnums\((\d+)\)/g)].map(m => Number(m[1])),
      typeIds: [...match[1].matchAll(/get_type3_nums\((\d+)\)/g)].map(m => Number(m[1])),
    })
  }
  const funcSources = new Map()
  for (const entry of entries) {
    funcSources.set(entry.funcName, findFunction(codeById, entry.funcName))
  }
  return {
    getSlotitemEffect: util.getSlotitemEffect,
    version,
    entries,
    funcSources,
  }
}

/**
 * @param {object} game from loadGame
 * @param {{ gears: Map<number, object> }} master
 * @param {object} shipMst
 * @param {Array<{ id: number, level: number }>} gears
 * @returns {Record<string, number>}
 */
const gameBonus = (game, master, shipMst, gears) => {
  const ship = {
    mstID: shipMst.api_id,
    yomi: shipMst.api_yomi,
    shipTypeID: shipMst.api_stype,
    getClassType: () => shipMst.api_ctype,
  }
  const slots = gears.map(gear => ({
    mstID: gear.id,
    level: gear.level,
    equipType: master.gears.get(gear.id).api_type[2],
  }))
  const model = game.getSlotitemEffect(ship, slots)
  const result = {}
  for (const stat of STATS) {
    result[stat] = model ? model[stat] || 0 : 0
  }
  return result
}

/**
 * @param {object} game
 * @param {{ gears: Map<number, object> }} master
 * @returns {Map<number, { funcNames: string[], partners: Set<number> }>} gear id -> functions and partner gear ids
 */
const gearTargets = (game, master) => {
  const regularGears = [...master.gears.values()].filter(gear => gear.api_id < ABYSSAL_ID_FROM)
  const typeMembers = typeId => regularGears.filter(gear => gear.api_type[2] === typeId).map(gear => gear.api_id)
  const firstOf = filter => (regularGears.find(filter) || {}).api_id
  const radarIds = [
    firstOf(gear => [12, 13].includes(gear.api_type[2]) && gear.api_saku >= 5),
    firstOf(gear => [12, 13].includes(gear.api_type[2]) && gear.api_houm >= 8),
    firstOf(gear => [12, 13].includes(gear.api_type[2]) && gear.api_tyku >= 2),
  ].filter(Boolean)
  const targets = new Map()
  for (const entry of game.entries) {
    const src = game.funcSources.get(entry.funcName) || ''
    const partners = new Set()
    const patterns = [
      /(?:get_slotnums|haveSlotLevelNumOver|haveSlotLevelNum|get_each_level_nums)\((\d+)\)/g,
      /have_level_num_over_dict\[(\d+)\]/g,
      /have_slots_dict\[(\d+)\]/g,
    ]
    for (const pattern of patterns) {
      for (const match of src.matchAll(pattern)) {
        partners.add(Number(match[1]))
      }
    }
    for (const match of src.matchAll(/\(\[([\d,\s]+)\]\)/g)) {
      match[1].split(',').forEach(id => partners.add(Number(id)))
    }
    for (const match of src.matchAll(/get_type3_nums\((\d+)\)/g)) {
      const first = typeMembers(Number(match[1]))[0]
      if (first) {
        partners.add(first)
      }
    }
    if (/get_have_rader_nums|getUSSWaterRaderDict/.test(src)) {
      radarIds.forEach(id => partners.add(id))
    }
    const ownIds = entry.gearIds.concat(...entry.typeIds.map(typeMembers))
    for (const gearId of ownIds) {
      if (!master.gears.has(gearId)) {
        continue
      }
      const target = targets.get(gearId) || {
        funcNames: [],
        partners: new Set(),
      }
      target.funcNames.push(entry.funcName)
      partners.forEach(id => id !== gearId && master.gears.has(id) && target.partners.add(id))
      targets.set(gearId, target)
    }
  }
  return targets
}

module.exports = {
  STATS,
  LEVELS,
  ABYSSAL_ID_FROM,
  indexMaster,
  loadGame,
  gameBonus,
  gearTargets,
}
