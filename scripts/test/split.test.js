const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { parse } = require('@babel/parser')
const { splitBundle } = require('../lib/split')

const fixture = fs.readFileSync(path.join(__dirname, 'fixtures/bundle.txt'), 'utf8')

test('splitBundle writes one parseable file for each module', () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'split-')) + '/main.decompile'
  const result = splitBundle(fixture, outDir, {
    minModules: 2,
  })
  assert.strictEqual(result.modules, 2)
  const files = fs.readdirSync(outDir, {
    recursive: true,
  }).filter(name => name.endsWith('.ts'))
  assert.strictEqual(files.length, 2)
  for (const name of files) {
    parse(fs.readFileSync(path.join(outDir, name), 'utf8'), {
      sourceType: 'module',
    })
  }
})

test('splitBundle refuses an outDir that does not end in "decompile"', () => {
  assert.throws(() => splitBundle(fixture, 'x/out', {
    minModules: 2,
  }), /decompile/)
})
