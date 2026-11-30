// Run: node --test test/
// services/appVersionService.js: Play Console names releases like "32 (1.0.39)",
// and the hourly check must compare 1.0.39, not the whole name.
const test = require('node:test')
const assert = require('node:assert')
const Module = require('module')

// The service loads the database models; this test needs none of them.
const origLoad = Module._load
Module._load = function (request, ...rest) {
  if (request === '../models') return {}
  return origLoad.call(this, request, ...rest)
}
const { versionFromReleaseName } = require('../services/appVersionService')
Module._load = origLoad

test('reads x.y.z out of a Play Console release name', () => {
  assert.strictEqual(versionFromReleaseName('32 (1.0.39)'), '1.0.39')
  assert.strictEqual(versionFromReleaseName('40 (2.0.14)'), '2.0.14')
})

test('a plain version stays as it is', () => {
  assert.strictEqual(versionFromReleaseName('1.0.39'), '1.0.39')
})

test('no x.y.z in the name gives null, so nothing is updated', () => {
  assert.strictEqual(versionFromReleaseName('Release 31'), null)
  assert.strictEqual(versionFromReleaseName(undefined), null)
})
