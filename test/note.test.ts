import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  authorName,
  blockId,
  cleanDescription,
  frontmatterPatch,
  isStarted,
  newNoteBody,
  noteName,
  splitFrontmatter,
  updateQuotes,
  year,
  type LirrAnnotation,
  type LirrBook,
} from '../src/note.ts'

const ann = (id: string, progress: number, text: string, extra: Partial<LirrAnnotation> = {}): LirrAnnotation => ({
  id,
  bookId: 'b',
  kind: 'highlight',
  text,
  note: '',
  chapter: 'Chapitre 1',
  progress,
  createdAt: progress * 1000,
  updatedAt: 1,
  ...extra,
})
const A = ann('aaaa-1111', 0.1, 'Première citation.')
const B = ann('bbbb-2222', 0.5, 'Deuxième citation.')
const C = ann('cccc-3333', 0.3, 'Citation du milieu.')
const book: LirrBook = { id: '0123456789abcdef', title: "L'Étranger", author: 'Albert Camus', progress: 0.42 }

const body0 = newNoteBody({})

test('nom de fiche : Auteur - Titre, sans caractères interdits', () => {
  assert.equal(noteName({ title: "L'Étranger", author: 'Albert Camus' }), "Albert Camus - L'Étranger")
  assert.equal(noteName({ title: 'Sapiens: une brève histoire', author: 'Harari, Yuval' }), 'Yuval Harari - Sapiens une brève histoire')
  assert.equal(noteName({ title: 'Sans auteur', author: '' }), 'Sans auteur')
})

test('livre commencé : page tournée, surlignage ou terminé', () => {
  assert.equal(isStarted({ ...book, progress: 0 }, []), false)
  assert.equal(isStarted({ ...book, progress: 0.005 }, []), false)
  assert.equal(isStarted({ ...book, progress: 0.02 }, []), true)
  assert.equal(isStarted({ ...book, progress: 0 }, [A]), true)
  assert.equal(isStarted({ ...book, progress: 0 }, [{ ...A, kind: 'bookmark' }]), false)
  assert.equal(isStarted({ ...book, progress: 0.5, deleted: true }, [A]), false)
})

test('les citations arrivent dans la section Citations, dans l’ordre du livre', () => {
  const out = updateQuotes(body0, [B, A])
  const iA = out.indexOf('Première citation.')
  const iB = out.indexOf('Deuxième citation.')
  assert.ok(out.indexOf('## Citations') < iA && iA < iB)
  assert.ok(out.includes(`^${blockId(A.id)}`))
  assert.ok(out.includes('> [!quote] Chapitre 1 · 10 %'))
})

test('aucun doublon : relancer ne change rien', () => {
  const once = updateQuotes(body0, [A, B])
  assert.equal(updateQuotes(once, [A, B]), once)
  assert.equal(updateQuotes(updateQuotes(once, [A, B]), [A, B]), once)
})

test('nouvelle citation insérée à sa place : chaque réflexion reste sous sa citation', () => {
  let note = updateQuotes(body0, [A, B])
  note = note.replace(`^${blockId(A.id)}\n`, `^${blockId(A.id)}\n\nMa réflexion sur A.\n`)
  note = note.replace(`^${blockId(B.id)}\n`, `^${blockId(B.id)}\n\nMa réflexion sur B.\n`)
  const out = updateQuotes(note, [A, B, C])
  const order = ['Première citation.', 'Ma réflexion sur A.', 'Citation du milieu.', 'Deuxième citation.', 'Ma réflexion sur B.'].map((t) => out.indexOf(t))
  assert.deepEqual([...order].sort((x, y) => x - y), order, out)
  assert.ok(order.every((i) => i >= 0))
})

test('tout ce que le lecteur écrit hors des citations est préservé à l’identique', () => {
  let note = updateQuotes(body0, [A])
  note = note.replace('## Pourquoi je lis ce livre\n\n', '## Pourquoi je lis ce livre\n\nConseillé par Paul.\n')
  note = note.replace('## Concepts\n\n- ', '## Concepts\n\n- [[Absurde]]\n- [[Indifférence]]')
  note = note.replace(`^${blockId(A.id)}\n`, `^${blockId(A.id)}\n\n> Une citation à moi, juste avant la suivante\nEt une ligne.\n`)
  note += '\n## Bilan\n\nTrès bon livre.\n'
  const out = updateQuotes(note, [{ ...A, text: 'Première citation, corrigée.' }, B])
  for (const t of ['Conseillé par Paul.', '- [[Absurde]]\n- [[Indifférence]]', '> Une citation à moi, juste avant la suivante\nEt une ligne.', '## Bilan\n\nTrès bon livre.'])
    assert.ok(out.includes(t), `perdu : ${t}\n---\n${out}`)
  assert.ok(out.includes('> Première citation, corrigée.'))
  assert.ok(!out.includes('> Première citation.\n'))
  // la nouvelle citation (après A) va dans la section Citations, avant « Bilan »
  assert.ok(out.indexOf('Deuxième citation.') < out.indexOf('## Bilan'))
  assert.ok(out.indexOf('Et une ligne.') < out.indexOf('Deuxième citation.'))
})

test('une citation écrite par le lecteur collée au-dessus d’un bloc reste à lui', () => {
  let note = updateQuotes(body0, [A, B])
  // le lecteur colle sa propre citation juste au-dessus de B, sans ligne vide
  note = note.replace('> [!quote] Chapitre 1 · 50 %', '> Ma citation personnelle\n> [!quote] Chapitre 1 · 50 %')
  const out = updateQuotes(note, [A, { ...B, text: 'Deuxième, modifiée.' }])
  assert.ok(out.includes('> Ma citation personnelle\n> [!quote] Chapitre 1 · 50 %\n> Deuxième, modifiée.'))
})

test('surlignage supprimé dans Lirr : retiré s’il n’y a pas de réflexion, gardé et marqué sinon', () => {
  let note = updateQuotes(body0, [A, B, C])
  note = note.replace(`^${blockId(B.id)}\n`, `^${blockId(B.id)}\n\nJe tiens à cette réflexion.\n`)
  const out = updateQuotes(note, [{ ...A, deleted: true }, { ...B, deleted: true }, C])
  assert.ok(!out.includes('Première citation.'))
  assert.ok(!out.includes(blockId(A.id)))
  assert.ok(out.includes('> [!quote]- Retiré de Lirr · Chapitre 1 · 50 %\n> Deuxième citation.'))
  assert.ok(out.includes('Je tiens à cette réflexion.'))
  assert.ok(!/\n\n\n/.test(out.slice(out.indexOf('## Citations'))), 'pas de grands trous')
  assert.equal(updateQuotes(out, [{ ...A, deleted: true }, { ...B, deleted: true }, C]), out)
})

test('page du PDF d’origine à la place du pourcentage', () => {
  const out = updateQuotes(body0, [{ ...A, page: '70-71' }])
  assert.ok(out.includes('> [!quote] Chapitre 1 · p. 70-71\n> Première citation.'))
})

test('note Lirr reprise sous la citation, signets ignorés, surlignage inconnu laissé tel quel', () => {
  const withNote = ann('dddd-4444', 0.2, 'Avec note.', { note: 'à creuser' })
  const out = updateQuotes(body0, [withNote, ann('eeee-5555', 0.25, 'signet', { kind: 'bookmark' })])
  assert.ok(out.includes('> Avec note.\n>\n> **Note Lirr :** à creuser ^lirr-dddd4444'))
  assert.ok(!out.includes('signet'))
  // le surlignage n'est pas (encore) dans les données reçues : la citation reste
  assert.equal(updateQuotes(out, []), out)
})

test('fiche sans section Citations (supprimée par le lecteur) : elle est recréée à la fin', () => {
  const out = updateQuotes('## Mes notes\n\nTexte libre.\n', [A])
  assert.ok(out.startsWith('## Mes notes\n\nTexte libre.\n\n## Citations\n\n> [!quote]'))
})

test('propriétés : tenues à jour ou remplies une seule fois, jamais réécrites si corrigées', () => {
  const info = { isbn: '9782070360024', subjects: ['Roman'], publisher: 'Gallimard', published: '1942', language: 'fr' }
  const p1 = frontmatterPatch({}, book, info, { genre: 'Littérature', themes: ['Absurde'] }, 'Lectures/Couvertures/x.jpg', Date.UTC(2026, 11, 9))
  assert.deepEqual(p1, {
    lirr: book.id,
    titre: "L'Étranger",
    auteur: 'Albert Camus',
    couverture: '[[Lectures/Couvertures/x.jpg]]',
    isbn: '9782070360024',
    genre: 'Littérature',
    themes: ['Roman', 'Absurde'],
    editeur: 'Gallimard',
    parution: '1942',
    langue: 'fr',
    statut: 'en cours',
    progression: 42,
    debut: '2026-12-09',
    tags: ['lecture'],
  })
  // le lecteur corrige le genre et les thèmes : rien n'est réécrit, seule la progression bouge
  const fm = { ...p1, genre: 'Roman philosophique', themes: ['Absurde', 'Justice'] }
  assert.deepEqual(frontmatterPatch(fm, book, info, { genre: 'Littérature' }, 'Lectures/Couvertures/x.jpg'), {})
  assert.deepEqual(frontmatterPatch(fm, { ...book, progress: 0.6 }, info, undefined, undefined), { progression: 60 })
  const done = frontmatterPatch(fm, { ...book, finished: true, lastReadAt: Date.UTC(2026, 11, 20) }, info, undefined, undefined)
  assert.deepEqual(done, { statut: 'terminé', progression: 100, fin: '2026-12-20' })
})

test('propriétés et corps séparés', () => {
  const { front, body } = splitFrontmatter('---\nlirr: x\n---\n## Citations\n')
  assert.equal(front, '---\nlirr: x\n---\n')
  assert.equal(body, '## Citations\n')
})

test('auteurs, année et résumé remis au propre', () => {
  assert.equal(authorName('Bradbury,Ray'), 'Ray Bradbury')
  assert.equal(authorName('Harari, Yuval Noah'), 'Yuval Noah Harari')
  assert.equal(authorName('Albert Camus'), 'Albert Camus')
  assert.equal(authorName('Deleuze, Gilles ; Guattari, Félix'), 'Gilles Deleuze, Félix Guattari')
  assert.equal(noteName({ title: 'Fahrenheit 451', author: 'Bradbury,Ray' }), 'Ray Bradbury - Fahrenheit 451')
  assert.equal(year('2006-03-01T23:00:00+00:00'), '2006')
  assert.equal(year('1953'), '1953')
  assert.equal(year(undefined), undefined)
  assert.equal(cleanDescription('Porté à l’écran par Truffaut. http://www.amazon.fr/x/dp/2070415732'), 'Porté à l’écran par Truffaut.')
})

test('fiche neuve : sections du lecteur en tête, résumé replié en bas, pas d’image', () => {
  const body = newNoteBody({ description: 'Un résumé. https://boutique.example/x' })
  const order = ['## Pourquoi je lis ce livre', '## Concepts', '## Citations', '## À propos du livre', "> [!abstract]- Résumé de l'éditeur", '> Un résumé.'].map((t) => body.indexOf(t))
  assert.ok(order.every((i, n) => i >= 0 && (n === 0 || i > order[n - 1])), body)
  assert.ok(!body.includes('![[') && !body.includes('http'))
  // une citation arrive dans « Citations », pas sous le résumé
  const out = updateQuotes(body, [A])
  assert.ok(out.indexOf('Première citation.') < out.indexOf('## À propos du livre'))
  assert.ok(!newNoteBody({}).includes('À propos'))
})

test('identifiant dans la citation : caché en Live Preview, en fin de dernière ligne', () => {
  const out = updateQuotes(body0, [A])
  assert.ok(out.includes(`> [!quote] Chapitre 1 · 10 %\n> Première citation. ^${blockId(A.id)}\n`))
  assert.ok(!out.includes(`\n^${blockId(A.id)}`))
})

test('ancien format (identifiant sur sa ligne) converti sans perdre ni dupliquer la réflexion', () => {
  const old = (a: LirrAnnotation, reflection: string) =>
    `> [!quote] Chapitre 1 · ${Math.round(a.progress * 100)} %\n> ${a.text}\n\n^${blockId(a.id)}\n${reflection}`
  // réflexion collée sous l'identifiant (A), ou après une ligne vide (B)
  const before = `## Citations\n\n${old(A, 'Collée juste dessous.\n')}\n${old(B, '\nAprès une ligne vide.\n')}`
  const out = updateQuotes(before, [A, B])
  assert.equal(
    out,
    `## Citations\n\n> [!quote] Chapitre 1 · 10 %\n> Première citation. ^${blockId(A.id)}\n\nCollée juste dessous.\n\n` +
      `> [!quote] Chapitre 1 · 50 %\n> Deuxième citation. ^${blockId(B.id)}\n\nAprès une ligne vide.\n`,
  )
  // stable : une deuxième synchronisation ne change rien, aucun doublon
  assert.equal(updateQuotes(out, [A, B]), out)
  assert.equal(out.split(blockId(A.id)).length, 2)
})

test('nouveau format : un surlignage supprimé avec réflexion reste, marqué, sans avaler la réflexion', () => {
  let note = updateQuotes(body0, [A, B])
  note = note.replace(`^${blockId(A.id)}\n`, `^${blockId(A.id)}\n\nMa réflexion.\n`)
  const out = updateQuotes(note, [{ ...A, deleted: true }, B])
  assert.ok(out.includes(`> [!quote]- Retiré de Lirr · Chapitre 1 · 10 %\n> Première citation. ^${blockId(A.id)}\n\nMa réflexion.`))
})
