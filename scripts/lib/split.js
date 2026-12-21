/**
 * Split main.patched.js into one readable .ts file for each webpack module.
 * Used by scripts/main-decompile.js. The outDir name must end in "decompile",
 * because the folder is deleted and written again on each run.
 */

const fs = require('fs')
const path = require('path')
const { parse } = require('@babel/parser')
const traverse = require('@babel/traverse').default
const generate = require('@babel/generator').default
const t = require('@babel/types')

/**
 * Folder guesses, in match order. Each keyword is a list of camelCase words (lower case).
 * @type {Array<[string, string[][]]>}
 */
const FOLDER_KEYWORDS = [
  ['battle_result', [['battle', 'result']]],
  ['battle', [['battle'], ['combat']]],
  ['sally', [['sally'], ['air', 'unit'], ['airunit'], ['air', 'base'], ['airbase'], ['expedition']]],
  ['map', [['map'], ['cell'], ['area']]],
  ['port', [['port']]],
  ['organize', [['organize'], ['deck']]],
  ['supply', [['supply']]],
  ['remodel', [['remodel'], ['kaizo']]],
  ['revamp', [['revamp']]],
  ['repair', [['repair'], ['ndock']]],
  ['arsenal', [['arsenal'], ['kdock']]],
  ['record', [['record']]],
  ['album', [['album']]],
  ['item', [['item'], ['shop']]],
  ['interior', [['interior'], ['furniture']]],
  ['duty', [['duty'], ['quest']]],
  ['prac', [['practice'], ['prac']]],
  ['jukebox', [['jukebox']]],
  ['wedding', [['wedding']]],
  ['title', [['title']]],
  ['minigame', [['minigame']]],
]

/**
 * Names of the TypeScript helpers that tsc puts at the top of a module.
 * @type {string[]}
 */
const TS_HELPERS = [
  '__importStar',
  '__importDefault',
  '__createBinding',
  '__setModuleDefault',
  '__exportStar',
]

/**
 * Split a name into lower-case words: "SALLY_AIRUNIT" -> [sally, airunit], "AirUnitBtn" -> [air, unit, btn].
 * @param {string} name
 * @returns {string[]}
 */
const splitWords = name =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[\s_.]+/)
    .filter(Boolean)
    .map(word => word.toLowerCase())

/**
 * @param {string[]} words
 * @param {string[]} keyword
 * @returns {boolean} true if keyword occurs in words as consecutive items
 */
const hasWords = (words, keyword) => {
  for (let i = 0; i + keyword.length <= words.length; i++) {
    if (keyword.every((word, j) => words[i + j] === word)) {
      return true
    }
  }
  return false
}

/**
 * @param {string} name
 * @returns {string|null} folder from FOLDER_KEYWORDS, or null
 */
const folderByName = name => {
  const words = splitWords(name)
  for (const [folder, keywords] of FOLDER_KEYWORDS) {
    if (keywords.some(keyword => hasWords(words, keyword))) {
      return folder
    }
  }
  return null
}

/**
 * Find the webpack module table: the object with the most numeric-key methods.
 * @param {object} ast
 * @returns {object[]} ObjectMethod paths
 */
const findModuleTable = (ast, minModules) => {
  let table = null
  traverse(ast, {
    ObjectExpression(objectPath) {
      const props = objectPath.node.properties
      if (props.length < minModules) {
        return
      }
      if (!props.every(prop => t.isObjectMethod(prop) && t.isNumericLiteral(prop.key))) {
        return
      }
      table = objectPath
      objectPath.stop()
    },
  })
  if (!table) {
    throw new Error('webpack module table not found')
  }
  return table.get('properties')
}

/**
 * @param {object} methodPath ObjectMethod path of one module
 * @param {number} index 0 module, 1 exports, 2 require
 * @returns {object|null} scope binding of the parameter
 */
const paramBinding = (methodPath, index) => {
  const param = methodPath.node.params[index]
  if (!param || !t.isIdentifier(param)) {
    return null
  }
  return methodPath.scope.getBinding(param.name)
}

/**
 * @param {object} nodePath any path in the module
 * @param {object} node Identifier node
 * @param {object|null} binding
 * @returns {boolean} true if node refers to binding
 */
const refersTo = (nodePath, node, binding) =>
  !!binding
  && t.isIdentifier(node)
  && nodePath.scope.getBinding(node.name) === binding

/**
 * Collect the export names and required ids of one module (before any change).
 * @param {object} methodPath
 * @returns {{ id: number, exportNames: string[], isCommonJs: boolean, requires: number[] }}
 */
const collectModule = methodPath => {
  const id = methodPath.node.key.value
  const moduleBinding = paramBinding(methodPath, 0)
  const exportsBinding = paramBinding(methodPath, 1)
  const requireBinding = paramBinding(methodPath, 2)
  const exportNames = []
  const requires = []
  let isCommonJs = false
  let isBarrel = false
  const addExport = name => {
    if (name === '__esModule' || exportNames.includes(name)) {
      return
    }
    exportNames.push(name)
  }
  methodPath.traverse({
    AssignmentExpression(assignPath) {
      const left = assignPath.node.left
      if (!t.isMemberExpression(left) || left.computed || !t.isIdentifier(left.property)) {
        return
      }
      if (refersTo(assignPath, left.object, exportsBinding)) {
        addExport(left.property.name)
        return
      }
      if (refersTo(assignPath, left.object, moduleBinding) && left.property.name === 'exports') {
        isCommonJs = true
      }
    },
    CallExpression(callPath) {
      const { callee, arguments: args } = callPath.node
      if (refersTo(callPath, callee, requireBinding) && t.isNumericLiteral(args[0])) {
        requires.push(args[0].value)
        return
      }
      // __exportStar(require(N), exports)
      if (refersTo(callPath, args[1], exportsBinding) && t.isCallExpression(args[0]) && refersTo(callPath, args[0].callee, requireBinding)) {
        isBarrel = true
        return
      }
      const isDefineProperty = t.isMemberExpression(callee)
        && t.isIdentifier(callee.object, { name: 'Object' })
        && t.isIdentifier(callee.property, { name: 'defineProperty' })
      if (isDefineProperty && refersTo(callPath, args[0], exportsBinding) && t.isStringLiteral(args[1])) {
        addExport(args[1].value)
      }
    },
  })
  return {
    id,
    exportNames,
    isCommonJs,
    isBarrel,
    requires,
  }
}

/**
 * Give each module a base name, a folder and a file path.
 * @param {Map<number, object>} modules id -> collected module (changed in place)
 */
const placeModules = modules => {
  const nameCount = new Map()
  for (const mod of modules.values()) {
    mod.namedExports = mod.exportNames.filter(name => name !== 'default')
    mod.baseName = mod.namedExports[0] || (mod.isBarrel ? `index.${mod.id}` : `m${mod.id}`)
    nameCount.set(mod.baseName, (nameCount.get(mod.baseName) || 0) + 1)
  }
  for (const mod of modules.values()) {
    if (nameCount.get(mod.baseName) > 1) {
      mod.baseName = `${mod.baseName}.${mod.id}`
    }
    mod.importers = []
    mod.folder = mod.namedExports.length || mod.isBarrel ? folderByName(mod.baseName) : 'vendor'
  }
  for (const mod of modules.values()) {
    for (const reqId of new Set(mod.requires)) {
      const target = modules.get(reqId)
      if (target) {
        target.importers.push(mod.id)
      }
    }
  }
  // Modules with no keyword take the folder most of their importers use.
  for (let round = 0; round < 5; round++) {
    let changed = false
    for (const mod of modules.values()) {
      if (mod.folder) {
        continue
      }
      const counts = new Map()
      for (const importerId of mod.importers) {
        const folder = modules.get(importerId).folder
        if (folder && folder !== 'vendor' && folder !== 'misc') {
          counts.set(folder, (counts.get(folder) || 0) + 1)
        }
      }
      if (!counts.size) {
        continue
      }
      mod.folder = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0]
      changed = true
    }
    if (!changed) {
      break
    }
  }
  for (const mod of modules.values()) {
    mod.folder = mod.folder || 'misc'
    mod.filePath = `${mod.folder}/${mod.baseName}.ts`
  }
}

/**
 * @param {object} from module
 * @param {object} to module
 * @returns {string} relative import path without extension
 */
const importPath = (from, to) => {
  const rel = path.posix.relative(path.posix.dirname(from.filePath), to.filePath).replace(/\.ts$/, '')
  return rel.startsWith('.') ? rel : `./${rel}`
}

/**
 * @param {object} node
 * @returns {string|null} helper name if node is `this && this.__X || ...`
 */
const tsHelperName = node => {
  if (!t.isLogicalExpression(node, { operator: '||' })) {
    return null
  }
  const left = node.left
  if (!t.isLogicalExpression(left, { operator: '&&' }) || !t.isMemberExpression(left.right)) {
    return null
  }
  const name = left.right.property.name
  return TS_HELPERS.includes(name) ? name : null
}

/**
 * Change one module in place and return the source of its file.
 * @param {object} methodPath
 * @param {object} mod placed module
 * @param {Map<number, object>} modules
 * @param {string} version
 * @returns {string}
 */
const transformModule = (methodPath, mod, modules, version) => {
  const scope = methodPath.scope
  const bodyPath = methodPath.get('body')
  const usedNames = new Set()
  methodPath.traverse({
    Identifier(idPath) {
      if (idPath.isReferencedIdentifier() || idPath.isBindingIdentifier()) {
        usedNames.add(idPath.node.name)
      }
    },
  })
  const uniqueName = base => {
    let name = base
    for (let n = 2; usedNames.has(name) || scope.hasBinding(name); n++) {
      name = `${base}_${n}`
    }
    usedNames.add(name)
    return name
  }

  // 1. Standard parameter names.
  const paramNames = [
    'module',
    'exports',
    'require',
  ]
  methodPath.node.params.forEach((param, index) => {
    if (!t.isIdentifier(param) || index > 2 || usedNames.has(paramNames[index])) {
      return
    }
    scope.rename(param.name, paramNames[index])
    usedNames.add(paramNames[index])
  })
  const exportsBinding = paramBinding(methodPath, 1)
  const requireBinding = paramBinding(methodPath, 2)

  // 2. TS helpers.
  const helpers = new Map()
  for (const statement of bodyPath.get('body')) {
    if (!statement.isVariableDeclaration()) {
      continue
    }
    const declarators = statement.get('declarations')
    const helperDeclarators = declarators.filter(decl => tsHelperName(decl.node.init))
    if (!helperDeclarators.length) {
      continue
    }
    for (const decl of helperDeclarators) {
      helpers.set(decl.node.id.name, tsHelperName(decl.node.init))
    }
    // A declarator with no init that only the helpers use (the cache var of __importStar).
    for (const decl of declarators) {
      if (decl.node.init || !t.isIdentifier(decl.node.id)) {
        continue
      }
      const binding = scope.getBinding(decl.node.id.name)
      const onlyInHelpers = binding.referencePaths
        .concat(binding.constantViolations)
        .every(ref => helperDeclarators.some(helper => ref.isDescendant(helper)))
      if (onlyInHelpers) {
        helperDeclarators.push(decl)
      }
    }
    for (const decl of helperDeclarators) {
      decl.remove()
    }
  }
  const helperOf = (nodePath, node) => {
    if (!t.isIdentifier(node)) {
      return null
    }
    return helpers.get(node.name) || null
  }
  const isRequireCall = (nodePath, node) =>
    t.isCallExpression(node)
    && refersTo(nodePath, node.callee, requireBinding)
    && t.isNumericLiteral(node.arguments[0])

  // 3. Noise and export-star.
  const reexportIds = []
  const isExportsMember = (nodePath, node) =>
    t.isMemberExpression(node)
    && refersTo(nodePath, node.object, exportsBinding)
  const isVoidExportChain = (nodePath, node) => {
    if (!t.isAssignmentExpression(node) || !isExportsMember(nodePath, node.left)) {
      return false
    }
    if (t.isUnaryExpression(node.right, { operator: 'void' })) {
      return true
    }
    return isVoidExportChain(nodePath, node.right)
  }
  const isNoise = (nodePath, node) => {
    if (isVoidExportChain(nodePath, node)) {
      return true
    }
    if (!t.isCallExpression(node)) {
      return false
    }
    if (t.isIdentifier(node.callee, { name: 'defineModule' })) {
      return true
    }
    const callee = node.callee
    const isEsModuleFlag = t.isMemberExpression(callee)
      && t.isIdentifier(callee.object, { name: 'Object' })
      && t.isIdentifier(callee.property, { name: 'defineProperty' })
      && t.isStringLiteral(node.arguments[1], { value: '__esModule' })
    if (isEsModuleFlag) {
      return true
    }
    const isExportStar = helperOf(nodePath, callee) === '__exportStar' && isRequireCall(nodePath, node.arguments[0])
    if (isExportStar) {
      reexportIds.push(node.arguments[0].arguments[0].value)
      return true
    }
    return false
  }
  methodPath.traverse({
    Directive(directivePath) {
      if (directivePath.node.value.value === 'use strict') {
        directivePath.remove()
      }
    },
    VariableDeclaration(declPath) {
      const decls = declPath.node.declarations
      const isNullConst = declPath.node.kind === 'const'
        && decls.length === 1
        && t.isNullLiteral(decls[0].init)
        && t.isIdentifier(decls[0].id)
        && decls[0].id.name.startsWith('_')
      if (isNullConst) {
        declPath.remove()
      }
    },
    ExpressionStatement(statementPath) {
      const expr = statementPath.node.expression
      if (isNoise(statementPath, expr)) {
        statementPath.remove()
        return
      }
      if (!t.isSequenceExpression(expr)) {
        return
      }
      const kept = expr.expressions.filter(item => !isNoise(statementPath, item))
      if (!kept.length) {
        statementPath.remove()
        return
      }
      if (kept.length === expr.expressions.length) {
        return
      }
      statementPath.get('expression').replaceWith(kept.length === 1 ? kept[0] : t.sequenceExpression(kept))
    },
    CallExpression(callPath) {
      // __importStar(require(N)) / __importDefault(require(N)) -> require(N)
      const helper = helperOf(callPath, callPath.node.callee)
      if (helper !== '__importStar' && helper !== '__importDefault') {
        return
      }
      if (isRequireCall(callPath, callPath.node.arguments[0])) {
        callPath.replaceWith(callPath.node.arguments[0])
      }
    },
  })

  // 4. Requires -> imports.
  const imports = []
  const requirePaths = []
  methodPath.traverse({
    CallExpression(callPath) {
      if (isRequireCall(callPath, callPath.node)) {
        requirePaths.push(callPath)
      }
    },
  })
  for (const callPath of requirePaths) {
    const reqId = callPath.node.arguments[0].value
    const target = modules.get(reqId)
    if (!target) {
      t.addComment(callPath.node, 'trailing', ' unknown module ')
      continue
    }
    const source = importPath(mod, target)
    const declPath = callPath.parentPath
    const isTopDeclarator = declPath.isVariableDeclarator()
      && t.isIdentifier(declPath.node.id)
      && declPath.parentPath.parentPath === bodyPath
    if (!isTopDeclarator) {
      callPath.replaceWith(t.callExpression(t.identifier('require'), [
        t.stringLiteral(source),
      ]))
      continue
    }
    const alias = uniqueName(target.baseName.replace(/\./g, '_'))
    scope.rename(declPath.node.id.name, alias)
    imports.push(t.importDeclaration([
      t.importNamespaceSpecifier(t.identifier(alias)),
    ], t.stringLiteral(source)))
    declPath.remove()
  }

  // 5. Local names -> export names.
  methodPath.traverse({
    AssignmentExpression(assignPath) {
      const { left, right } = assignPath.node
      if (!isExportsMember(assignPath, left) || left.computed || !t.isIdentifier(left.property)) {
        return
      }
      const name = left.property.name
      const local = t.isAssignmentExpression(right) ? right.left : right
      if (!t.isIdentifier(local) || local.name === name || !t.isValidIdentifier(name) || usedNames.has(name)) {
        return
      }
      const binding = assignPath.scope.getBinding(local.name)
      if (!binding || binding.scope !== scope) {
        return
      }
      scope.rename(local.name, name)
      usedNames.add(name)
    },
  })

  const reexports = reexportIds
    .filter(reqId => modules.has(reqId))
    .map(reqId => t.exportAllDeclaration(t.stringLiteral(importPath(mod, modules.get(reqId)))))
  const program = t.program([
    ...imports,
    ...reexports,
    ...bodyPath.node.body,
  ])
  const code = generate(program, {
    jsescOption: {
      minimal: true,
    },
  }).code
  const importedBy = mod.importers.map(importerId => importPath(mod, modules.get(importerId)))
  const header = [
    '// @ts-nocheck',
    '/**',
    ` * Module ${mod.id} of main.js ${version}`,
    ` * Exports: ${mod.isCommonJs && !mod.namedExports.length ? 'module.exports' : mod.exportNames.join(', ') || (mod.isBarrel ? '(re-exports only)' : '(none)')}`,
    ` * Folder: ${mod.folder} (guessed)`,
    ` * Imported by: ${importedBy.join(', ') || '(none)'}`,
    ' */',
  ].join('\n')
  return `${header}\n${code}\n`
}

/**
 * Check that each module has one file and that each file parses.
 * @param {string} outDir
 * @param {Map<number, object>} modules
 * @returns {string[]} errors
 */
const checkOutput = (outDir, modules) => {
  const errors = []
  const paths = new Set([...modules.values()].map(mod => mod.filePath))
  if (paths.size !== modules.size) {
    errors.push(`${modules.size} modules but ${paths.size} unique paths`)
  }
  for (const mod of modules.values()) {
    const file = path.join(outDir, mod.filePath)
    try {
      parse(fs.readFileSync(file, 'utf8'), {
        sourceType: 'module',
        allowReturnOutsideFunction: true,
      })
    } catch (err) {
      errors.push(`${mod.filePath} (module ${mod.id}): ${err.message}`)
    }
  }
  return errors
}

/**
 * Split a main.patched.js source into one .ts file for each webpack module.
 * @param {string} source main.patched.js source
 * @param {string} outDir output folder, its name must end in "decompile"
 * @param {{ minModules?: number }} [options] minModules: smallest module table to accept
 * @returns {{ modules: number, version: string, folders: string, errors: string[] }}
 */
const splitBundle = (source, outDir, options = {}) => {
  const minModules = options.minModules || 100
  if (!path.basename(path.resolve(outDir)).endsWith('decompile')) {
    throw new Error(`outDir "${outDir}" must end in "decompile", because it is deleted on each run`)
  }
  const version = (source.match(/main\.js (\S+)/) || [])[1] || 'unknown'
  const ast = parse(source, {
    sourceType: 'script',
  })
  const methodPaths = findModuleTable(ast, minModules)
  const modules = new Map()
  for (const methodPath of methodPaths) {
    const mod = collectModule(methodPath)
    modules.set(mod.id, mod)
  }
  placeModules(modules)

  fs.rmSync(outDir, {
    recursive: true,
    force: true,
  })
  const folderCount = new Map()
  for (const methodPath of methodPaths) {
    const mod = modules.get(methodPath.node.key.value)
    const file = path.join(outDir, mod.filePath)
    fs.mkdirSync(path.dirname(file), {
      recursive: true,
    })
    fs.writeFileSync(file, transformModule(methodPath, mod, modules, version))
    folderCount.set(mod.folder, (folderCount.get(mod.folder) || 0) + 1)
  }

  return {
    modules: modules.size,
    version,
    folders: [...folderCount.entries()].sort().map(([folder, count]) => `${folder}=${count}`).join(' '),
    errors: checkOutput(outDir, modules),
  }
}

module.exports = {
  splitBundle,
}
