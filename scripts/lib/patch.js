/**
 * Safe edits to KC3Kai GearBonus.js: add a failing ship to the ids lists of a passing remodel sibling.
 */

const fs = require('fs')
const path = require('path')
const { loadKc3 } = require('./kc3')

/**
 * @param {string} source GearBonus.js text
 * @param {number|string} key entry key, for example 586 or "t3_11"
 * @returns {{ start: number, end: number, lines: string[] }|null} 1-based line range of the entry
 */
const findEntry = (source, key) => {
  const lines = source.split('\n')
  const start = lines.findIndex(line => line === `\t\t\t"${key}": {`)
  if (start < 0) {
    return null
  }
  const end = lines.findIndex((line, index) => index > start && line === '\t\t\t},')
  return {
    start: start + 1,
    end: end + 1,
    lines: lines.slice(start, end + 1),
  }
}

/**
 * Add a ship after its sibling in each `ids` list of one entry that holds the sibling.
 * @param {string} source GearBonus.js text
 * @param {number} gearId entry key
 * @param {number} ship ship id to add
 * @param {number} sibling ship id that is already in the list
 * @returns {string|null} new source, or null when the sibling is in no ids list of the entry
 */
const proposeIdEdits = (source, gearId, ship, sibling) => {
  const entry = findEntry(source, gearId)
  if (!entry) {
    return null
  }
  const siblingPattern = new RegExp(`\\b${sibling}\\b`)
  const shipPattern = new RegExp(`\\b${ship}\\b`)
  let changed = false
  const entryText = entry.lines.join('\n').replace(/ids: \[([^\]]*)\]/g, (whole, list) => {
    if (!siblingPattern.test(list) || shipPattern.test(list)) {
      return whole
    }
    changed = true
    return `ids: [${list.replace(siblingPattern, `${sibling}, ${ship}`)}]`
  })
  if (!changed) {
    return null
  }
  const lines = source.split('\n')
  lines.splice(entry.start - 1, entry.lines.length, entryText)
  return lines.join('\n')
}

/**
 * Try one edit for each fail and keep the edits that verify accepts.
 * @param {string} source GearBonus.js text
 * @param {Array<{ gearId: number, ship: number }>} fails one item for each failing gear and ship
 * @param {(ship: number, gearId: number) => number[]} siblingsOf passing siblings, closest first
 * @param {(gearId: number, newSource: string) => { fixed: number, broken: number }} verify
 * @returns {{ source: string, edits: Array<{ gearId: number, ship: number, sibling: number, fixed: number }> }}
 */
const planEdits = (source, fails, siblingsOf, verify) => {
  const edits = []
  let current = source
  for (const fail of fails) {
    for (const sibling of siblingsOf(fail.ship, fail.gearId)) {
      const next = proposeIdEdits(current, fail.gearId, fail.ship, sibling)
      if (!next) {
        continue
      }
      const result = verify(fail.gearId, next)
      if (result.fixed > 0 && result.broken === 0) {
        current = next
        edits.push({
          ...fail,
          sibling,
          fixed: result.fixed,
        })
      }
      break
    }
  }
  return {
    source: current,
    edits,
  }
}

/**
 * @param {Map<number, object>} ships ship master data by id
 * @param {number} shipId
 * @returns {number[]} other ships of the same remodel chain, closest first
 */
const remodelSiblings = (ships, shipId) => {
  const next = id => Number((ships.get(id) || {}).api_aftershipid) || 0
  const before = new Map()
  ships.forEach(ship => {
    const after = Number(ship.api_aftershipid) || 0
    if (after && !before.has(after)) {
      before.set(after, ship.api_id)
    }
  })
  const result = []
  const seen = new Set([
    shipId,
  ])
  let down = before.get(shipId)
  let up = next(shipId)
  while (down || up) {
    for (const id of [down, up]) {
      if (id && !seen.has(id)) {
        seen.add(id)
        result.push(id)
      }
    }
    down = down && before.get(down)
    up = up && next(up)
    up = seen.has(up) ? 0 : up
    down = seen.has(down) ? 0 : down
  }
  return result
}

/**
 * @param {object} fail one fail of checkCases
 * @returns {string} key of the case
 */
const caseKey = fail => `${fail.ship}:${fail.gears.map(gear => `${gear.id}*${gear.level}`).join('+')}`

/**
 * Lines that differ between two texts with the same line count.
 * @param {string} before
 * @param {string} after
 * @returns {string} "-"/"+" pairs with line numbers
 */
const lineDiff = (before, after) => {
  const oldLines = before.split('\n')
  const newLines = after.split('\n')
  const out = []
  oldLines.forEach((line, index) => {
    if (line !== newLines[index]) {
      out.push(`@@ ${index + 1}\n-${line}\n+${newLines[index]}`)
    }
  })
  return out.join('\n')
}

/**
 * The "patch" command: check all gears, propose ids edits for the failing ships, verify each one.
 * @param {object} api exports of gearbonus.js
 * @param {boolean} isWrite true to write GearBonus.js
 */
const commandPatch = (api, isWrite) => {
  const { CONFIG, requirePath } = api
  const ctx = api.loadContext()
  const data = api.gameData(ctx, null)
  const rows = api.checkGears(ctx, data, null)
  const gearFile = path.join(requirePath(CONFIG, 'kc3Root'), CONFIG.gearBonusFile)
  const source = fs.readFileSync(gearFile, 'utf8')
  const failKeys = new Map(rows.map(row => [row.gearId, new Set(row.fails.map(caseKey))]))
  const fails = []
  for (const row of rows.filter(item => item.status === 'MISMATCH' || item.status === 'MISSING')) {
    new Set(row.fails.map(fail => fail.ship)).forEach(ship => fails.push({
      gearId: row.gearId,
      ship,
    }))
  }
  const siblingsOf = (ship, gearId) => remodelSiblings(ctx.master.ships, ship)
    .filter(id => ![...failKeys.get(gearId)].some(key => key.startsWith(`${id}:`)))
  const verify = (gearId, newSource) => {
    const kc3 = loadKc3(requirePath(CONFIG, 'kc3Root'), ctx.start2, newSource)
    const oldKeys = failKeys.get(gearId)
    const newKeys = new Set(api.checkCases(kc3, ctx.master, data.gears[gearId].cases).fails.map(caseKey))
    return {
      fixed: [...oldKeys].filter(key => !newKeys.has(key)).length,
      broken: [...newKeys].filter(key => !oldKeys.has(key)).length,
    }
  }
  console.info(`${fails.length} failing gear/ship pairs: trying ids edits`)
  const result = planEdits(source, fails, siblingsOf, verify)
  if (!result.edits.length) {
    console.info('no edits')
    return
  }
  result.edits.forEach(edit => console.info(`gear ${edit.gearId}: add ship ${edit.ship} after ${edit.sibling} (fixes ${edit.fixed} cases)`))
  console.info(lineDiff(source, result.source))
  if (!isWrite) {
    console.info(`dry run: ${result.edits.length} edits. Use --write to change ${gearFile}`)
    return
  }
  fs.writeFileSync(gearFile, result.source)
  console.info(`wrote ${result.edits.length} edits to ${gearFile}`)
}

module.exports = {
  findEntry,
  proposeIdEdits,
  planEdits,
  remodelSiblings,
  commandPatch,
}
