const test = require('node:test')
const assert = require('node:assert')
const { unminifySource } = require('../lib/unminify')

/** Split output: header plus a minified body. */
const splitFile = [
  '// @ts-nocheck',
  '/**',
  ' * Module 1 of main.js 0.0.0',
  ' */',
  'exports.f = function (_a) {',
  '  let _b = 0;',
  '  return _a >= 2 && (_b += 1), _b;',
  '};',
  '',
].join('\n')

test('unminifySource keeps the header and expands && and comma code', async () => {
  const code = await unminifySource(splitFile, 'x.ts')
  assert.ok(code.startsWith('// @ts-nocheck\n/**\n * Module 1 of main.js 0.0.0\n */\n'), code)
  assert.match(code, /if \(_a >= 2\) \{\s+_b \+= 1;\s+\}\s+return _b;/)
})

test('unminifySource works on a file without a header', async () => {
  const code = await unminifySource('let a = 1, b = 2;\n', 'x.ts')
  assert.match(code, /^let a = 1;\s+let b = 2;/)
})
