/**
 * Make the split .ts files easier to read with wakaru (`@wakaru/unminify`):
 * `a && (b += 1)` -> `if`, comma code -> statements, `!0` -> `true`, and more.
 * Local names (`_jbn`) stay: the obfuscator removed the original names.
 */

const fs = require('fs')
const path = require('path')
const { runDefaultTransformationRules } = require('@wakaru/unminify')

/** Last line of the header that lib/split.js writes. wakaru drops comments at the top, so the header is cut off first. */
const HEADER_END = '\n */\n'

/**
 * @param {string} source text of one split file
 * @param {string} filePath file name, for wakaru messages
 * @returns {Promise<string>} the header (unchanged) plus the unminified body
 */
const unminifySource = async (source, filePath) => {
  const headerEnd = source.indexOf(HEADER_END)
  const bodyStart = headerEnd < 0 ? 0 : headerEnd + HEADER_END.length
  const result = await runDefaultTransformationRules({
    source: source.slice(bodyStart),
    path: filePath,
  })
  return `${source.slice(0, bodyStart)}${result.code.trim()}\n`
}

/**
 * Unminify each .ts file of a folder in place.
 * @param {string} dir folder from lib/split.js
 * @returns {Promise<{ files: number, errors: string[] }>}
 */
const unminifyDir = async dir => {
  // ponytail: one file at a time (about 5 min for 2200 files), use worker_threads if that is too slow
  const files = fs.readdirSync(dir, {
    recursive: true,
  }).filter(name => name.endsWith('.ts'))
  const errors = []
  for (const name of files) {
    const file = path.join(dir, name)
    try {
      fs.writeFileSync(file, await unminifySource(fs.readFileSync(file, 'utf8'), name))
    } catch (err) {
      errors.push(`${name}: ${err.message}`)
    }
  }
  return {
    files: files.length,
    errors,
  }
}

module.exports = {
  unminifySource,
  unminifyDir,
}
