// Scénario complet : serveur Lirr réel (lancé à part), coffre simulé.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import LirrPlugin from '../../src/main.ts'
import { FakeApp } from './fake-obsidian.ts'

const URL_ = process.env.LIRR_URL!
const KEY = process.env.LIRR_KEY!
;(globalThis as any).notices = []
;(globalThis as any).window = globalThis

const call = async (path: string, body?: unknown, method = 'POST', raw?: Uint8Array) => {
  const r = await fetch(URL_ + path, { method, headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' }, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) })
  if (!r.ok) throw new Error(`${path} ${r.status} ${await r.text()}`)
  return r
}
const file = new TextEncoder().encode('sapiens epub')
const ID = createHash('sha1').update(file).digest('hex').slice(0, 16)
const file2 = new TextEncoder().encode('pas commencé')
const ID2 = createHash('sha1').update(file2).digest('hex').slice(0, 16)
const now = Date.now()
const book = (extra = {}) => ({ id: ID, title: 'Sapiens', author: 'Yuval Noah Harari', format: 'epub', size: 1, addedAt: now, updatedAt: now, lastReadAt: now, progress: 0.12, positionAt: now, ...extra })
const ann = (id: string, progress: number, text: string, extra = {}) => ({ id, bookId: ID, kind: 'highlight', cfi: 'x', text, color: 'yellow', style: 'highlight', note: '', chapter: 'Partie 1', progress, createdAt: now + progress, updatedAt: Date.now(), ...extra })

// Lirr : deux livres, l'un commencé avec deux surlignages, l'autre pas ouvert
await call('/api/sync', { since: 0, books: [book(), { ...book(), id: ID2, title: 'Pas commencé', progress: 0, positionAt: undefined }], annotations: [ann('a1', 0.05, 'Il y a environ 13,5 milliards d’années.'), ann('a3', 0.11, 'La révolution cognitive.')] })
await call(`/api/covers/${ID}`, undefined, 'PUT', new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]))
await call(`/api/meta/${ID}`, { isbn: '9782226257017', publisher: 'Albin Michel', language: 'fr', published: '2015', description: 'Une brève histoire de l’humanité.' }, 'PUT')

const app = new FakeApp()
const plugin = new LirrPlugin(app as any, {} as any)
plugin.stored = { url: URL_, key: KEY }
await plugin.onload()

// 1er passage : la fiche est créée
await plugin.run(true)
const path = 'Lectures/Yuval Noah Harari - Sapiens.md'
let note = app.files.get(path) as string
assert.ok(note, `fiche absente ; fichiers : ${[...app.files.keys()]}`)
assert.ok(![...app.files.keys()].some((k) => k.includes('Pas commencé')), 'pas de fiche pour un livre pas commencé')
assert.ok(app.files.get(`Lectures/Couvertures/${ID}.jpg`) instanceof ArrayBuffer, 'couverture enregistrée')
console.log('--- fiche créée ---\n' + note)

// 2e passage sans changement : aucune écriture
let w = app.writes
await plugin.run(false)
assert.equal(app.writes, w, 'aucune écriture quand rien ne change')

// Le lecteur écrit dans sa fiche
note = note
  .replace('## Pourquoi je lis ce livre\n\n', '## Pourquoi je lis ce livre\n\nRecommandé par un client historien.\n')
  .replace('## Concepts\n\n- ', '## Concepts\n\n- [[Révolution cognitive]]')
  .replace('^lirr-a1\n', '^lirr-a1\n\nÉchelle de temps vertigineuse.\n')
  .replace(/genre: .*\n/, 'genre: Essai\n')
app.files.set(path, note)

// Dans Lirr : un surlignage entre les deux, un supprimé (sans réflexion), le premier modifié, livre terminé
await call('/api/sync', {
  since: 0,
  books: [book({ progress: 1, finished: true, updatedAt: Date.now() + 10, positionAt: Date.now() + 10, lastReadAt: Date.now() })],
  annotations: [
    ann('a1', 0.05, 'Il y a environ 13,5 milliards d’années, matière et énergie.', { updatedAt: Date.now() + 20 }),
    ann('a2', 0.08, 'Nouvelle citation au milieu.', { note: 'à relire' }),
    ann('a3', 0.11, 'La révolution cognitive.', { deleted: true, updatedAt: Date.now() + 20 }),
  ],
})
await plugin.run(false)
const out = app.files.get(path) as string
console.log('--- après lecture et suppressions ---\n' + out)
for (const t of ['Recommandé par un client historien.', '- [[Révolution cognitive]]', 'Échelle de temps vertigineuse.', 'genre: Essai'])
  assert.ok(out.includes(t), `perdu : ${t}`)
assert.ok(out.includes('matière et énergie.'), 'citation modifiée')
assert.ok(!out.includes('La révolution cognitive.'), 'citation supprimée')
assert.ok(out.indexOf('Échelle de temps vertigineuse.') < out.indexOf('Nouvelle citation au milieu.'), 'réflexion restée sous sa citation')
assert.ok(out.includes('statut: terminé') && out.includes('progression: 100'))
w = app.writes
await plugin.run(false)
assert.equal(app.writes, w, 'stable après coup')
console.log('OK : scénario complet')
