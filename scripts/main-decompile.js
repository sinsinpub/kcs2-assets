/**
 * Decompile the raw game main.js into readable modules.
 *
 *   public/main.js -> public/main.patched.js -> public/main.decompile/ (-> wakaru unminify)
 *
 * Usage: node main-decompile.js
 * Change the paths in CONFIG. Relative paths start at the repo root.
 */

/** Paths and options. Relative paths start at the repo root. */
const CONFIG = {
  /** Raw main.js from the game server (obfuscated) */
  input: 'public/main.js',
  /** Deobfuscated main.js that runs in Node.js (input of gearbonus.js) */
  patchedOutput: 'public/main.patched.js',
  /** One .ts file for each webpack module. The folder name must end in "decompile": it is deleted on each run */
  outDir: 'public/main.decompile',
  /** Temp folder for the string decoder */
  workDir: 'public/.work',
  /** Game constants file, gives the version (VersionInfo.scriptVesion) */
  kcsConst: 'kcs2/gadget_html5/js/kcs_const.js',
  /** Folder with decode-patched.js and patch.js of the old deobfuscator */
  deobfuscatorDir: 'kcs2/js/kancolle-main/src',
  /** Decoder passes (same as build-nodl.js) */
  decoderPasses: 9,
  /** Run wakaru on the .ts files (if, statements instead of && and comma code). It adds about 5 min */
  unminify: true,
}

const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')
const beautify = require('js-beautify').js
const { splitBundle } = require('./lib/split')
const { unminifyDir } = require('./lib/unminify')

/** Repo root, the base of the relative CONFIG paths. */
const ROOT = path.resolve(__dirname, '..')

/**
 * @param {string} configPath path from CONFIG
 * @returns {string} absolute path
 */
const fromRoot = configPath => path.resolve(ROOT, configPath)

/**
 * @param {string} key CONFIG key of an input file
 * @returns {string} file text
 */
const readInput = key => {
  const file = fromRoot(CONFIG[key])
  if (!fs.existsSync(file)) {
    throw new Error(`CONFIG.${key}: file not found: ${file}`)
  }
  return fs.readFileSync(file, 'utf8')
}

/**
 * @returns {string} scriptVesion from kcs_const.js
 */
const readVersion = () => {
  const match = readInput('kcsConst').match(/scriptVesion\s*=\s*["'](.+?)["']/)
  if (!match) {
    throw new Error(`CONFIG.kcsConst: no scriptVesion in ${CONFIG.kcsConst}`)
  }
  return match[1]
}

/**
 * Deobfuscate main.js, the same steps as kancolle-main/src/build-nodl.js.
 * @param {string} mainSource raw main.js
 * @param {string} version game version for the header
 * @returns {string} main.patched.js source
 */
const deobfuscate = (mainSource, version) => {
  const decoderSource = fs.readFileSync(path.join(fromRoot(CONFIG.deobfuscatorDir), 'decode-patched.js'), 'utf8')
  const patchSource = fs.readFileSync(path.join(fromRoot(CONFIG.deobfuscatorDir), 'patch.js'), 'utf8')

  const [mainDecoder1, mainFormatted_] = beautify(mainSource, {
    indent_size: 2,
  }).split('), ! function')
  const [mainFormatted, mainDecoder2] = mainFormatted_.split(';\n\nfunction')
  const mainDecoder = mainDecoder2 ? `${mainDecoder1}))\n\nfunction${mainDecoder2}` : `${mainDecoder1}))`

  // decode-patched.js reads and writes dist/main.patched.js in its working folder
  const workDir = fromRoot(CONFIG.workDir)
  const distDir = path.join(workDir, 'dist')
  fs.rmSync(workDir, {
    recursive: true,
    force: true,
  })
  fs.mkdirSync(distDir, {
    recursive: true,
  })
  const decodeFile = path.join(distDir, 'decode.js')
  const patchedFile = path.join(distDir, 'main.patched.js')
  fs.writeFileSync(decodeFile, `${mainDecoder}\n\n${decoderSource}`)
  fs.writeFileSync(patchedFile, `! function${mainFormatted}`.slice(0, mainDecoder2 ? -1 : -2) + ';')

  const decoderFunction = fs.readFileSync(decodeFile, 'utf8').match(/function (.+?)\(_.+?,.+?\) \{/)[1]
  const result = spawnSync('node', [
    'dist/decode.js',
    decoderFunction,
    String(CONFIG.decoderPasses),
    '',
  ], {
    cwd: workDir,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  if (result.status !== 0) {
    throw new Error(`decoder failed: ${result.stderr}`)
  }
  console.info(result.stdout.trim())

  const mainPatched = fs.readFileSync(patchedFile, 'utf8')
    .replace(/require\('window'\)/g, 'window')
    .replace(/require\('axios'\)/g, 'axios')
    .replace(/Object\.defineProperty\((\S+?), '__esModule'/g, "defineModule($1); Object.defineProperty($1, '__esModule'")
    .replace(/module\.exports = (\S+?)\((.+?)\)/, 'module.exports = registerModules($1($2))')
  fs.rmSync(workDir, {
    recursive: true,
    force: true,
  })
  return `${patchSource.replace('scriptVesion', version)}\n${mainPatched}`
}

/** Run all steps. */
const main = async () => {
  const version = readVersion()
  const patched = deobfuscate(readInput('input'), version)
  const patchedFile = fromRoot(CONFIG.patchedOutput)
  fs.mkdirSync(path.dirname(patchedFile), {
    recursive: true,
  })
  fs.writeFileSync(patchedFile, patched)
  console.info(`main.js ${version}: wrote ${CONFIG.patchedOutput}`)

  const result = splitBundle(patched, fromRoot(CONFIG.outDir))
  console.info(`main.js ${result.version}: ${result.modules} modules -> ${CONFIG.outDir} (${result.folders})`)
  if (result.errors.length) {
    console.error(`${result.errors.length} check errors:\n${result.errors.slice(0, 20).join('\n')}`)
    process.exitCode = 1
  }
  if (!CONFIG.unminify) {
    return
  }
  console.info(`unminify ${result.modules} files (about 5 min)...`)
  const unminified = await unminifyDir(fromRoot(CONFIG.outDir))
  console.info(`unminify: ${unminified.files} files, ${unminified.errors.length} errors`)
  if (unminified.errors.length) {
    console.error(unminified.errors.slice(0, 20).join('\n'))
    process.exitCode = 1
  }
}

module.exports = {
  CONFIG,
}

if (require.main === module) {
  main().catch(err => {
    console.error(`main-decompile: ${err.message}`)
    process.exitCode = 1
  })
}
