'use strict'
// Mains côté PC (1c.4) : Python livré en tête du PATH de bash, disque presque plein refusé clairement.
//   node --test mbiling_mains_client/mains.test.cjs
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')

const mains = require('./mains.cjs')

test('les raccourcis python3 et python mènent au Python livré', () => {
  const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'mains-'))
  const exe = path.join(dossier, 'python.exe')
  fs.writeFileSync(exe, '')
  assert.equal(mains.preparerPython([path.join(dossier, 'absent.exe')], path.join(dossier, 'bin')), null)
  const bin = mains.preparerPython([path.join(dossier, 'absent.exe'), exe], path.join(dossier, 'bin'))
  for (const nom of ['python3', 'python']) {
    const contenu = fs.readFileSync(path.join(bin, nom), 'utf8')
    assert.match(contenu, /^#!\/bin\/sh\nexec ".*python\.exe" "\$@"\n$/)
    assert.ok(contenu.includes(mains.versCheminBash(exe)))
  }
})

test('le dossier passe en tête du PATH, quelle que soit la casse de la clé', () => {
  assert.deepEqual(mains.avecPath({ Path: 'A' }, 'B'), { Path: `B${path.delimiter}A` })
  assert.deepEqual(mains.avecPath({ PATH: 'A' }, null), { PATH: 'A' })
  assert.equal(mains.avecPath({}, 'B').PATH, 'B')
  assert.ok(mains.espaceLibreMo(os.tmpdir()) > 0)
})

test('disque presque plein : la commande est refusée avec un message clair', async () => {
  const envoyes = []
  class FausseSocket {
    constructor() {
      this.readyState = 1
      FausseSocket.derniere = this
      setImmediate(() => this.onopen && this.onopen())
    }
    send(m) { envoyes.push(JSON.parse(m)) }
    close() {}
  }
  const moteur = mains.demarrer(
    { relais_url: 'wss://exemple.test/mains', bash: process.execPath, marge_timeout_s: 1, disque_min_mo: Number.MAX_SAFE_INTEGER,
      reconnexion: { delai_initial_ms: 1000, delai_max_ms: 1000 }, politique: {}, navigateur: { actif: false } },
    { jeton: 'j', WebSocket: FausseSocket, journal: () => {} })
  await new Promise((r) => setImmediate(r))
  FausseSocket.derniere.onmessage({ data: JSON.stringify({ t: 'exec', id: 'c1', script: 'echo bonjour', timeout: 5 }) })
  moteur.arreter()
  const sortie = envoyes.find((m) => m.t === 'sortie' && m.id === 'c1')
  assert.match(sortie.d, /presque plein/)
  assert.deepEqual(envoyes.find((m) => m.t === 'fin'), { t: 'fin', id: 'c1', code: 28 })
})
