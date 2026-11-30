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

test('retries when another server deleted our Play edit', async () => {
  let inserts = 0
  const fakeGoogle = {
    google: {
      auth: { GoogleAuth: class { async getClient() { return {} } } },
      androidpublisher: () => ({
        edits: {
          insert: async () => {
            inserts += 1
            if (inserts === 1) throw new Error('This Edit has been deleted.')
            return { data: { id: 'e1' } }
          },
          delete: async () => {},
          tracks: {
            get: async () => ({ data: { releases: [{ status: 'completed', name: '32 (1.0.39)' }] } }),
          },
        },
      }),
    },
  }
  const load = Module._load
  Module._load = function (request, ...rest) {
    if (request === '../models') return {}
    if (request === 'googleapis') return fakeGoogle
    return load.call(this, request, ...rest)
  }
  delete require.cache[require.resolve('../services/appVersionService')]
  const { fetchFromPlayStore } = require('../services/appVersionService')
  Module._load = load

  const realTimeout = global.setTimeout
  global.setTimeout = (fn) => realTimeout(fn, 0) // skip the 10–40 s wait
  try {
    assert.strictEqual(await fetchFromPlayStore('com.example'), '1.0.39')
    assert.strictEqual(inserts, 2)
  } finally {
    global.setTimeout = realTimeout
  }
})
