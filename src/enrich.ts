// Genre et thèmes d'un livre d'après son ISBN : catalogue de la BnF (sujets Rameau, forme,
// classification Dewey), puis Open Library en dernier recours. Gratuit, sans clé.
// Analyse pure (testée à part) ; les requêtes sont faites par le plugin.

import type { Extra } from './note.ts'

export const bnfUrl = (isbn13: string) => {
  const q = [`bib.isbn all "${isbn13}"`]
  const ten = isbn10(isbn13)
  if (ten) q.push(`bib.isbn all "${ten}"`) // la BnF n'indexe souvent que l'ISBN-10 des livres anciens
  return `https://catalogue.bnf.fr/api/SRU?version=1.2&operation=searchRetrieve&recordSchema=unimarcXchange&maximumRecords=1&query=${encodeURIComponent(q.join(' or '))}`
}

export const openLibraryUrl = (isbn13: string) => `https://openlibrary.org/api/books?bibkeys=ISBN:${isbn13}&format=json&jscmd=data`

/** ISBN-10 correspondant à un ISBN-13 en 978, ou null. */
export function isbn10(isbn13: string): string | null {
  if (!/^978\d{10}$/.test(isbn13)) return null
  const core = isbn13.slice(3, 12)
  let sum = 0
  for (let i = 0; i < 9; i++) sum += Number(core[i]) * (10 - i)
  const check = (11 - (sum % 11)) % 11
  return core + (check === 10 ? 'X' : String(check))
}

// Grandes classes Dewey : un genre lisible quand la BnF ne donne pas de forme
const DEWEY: Record<string, string> = {
  '0': 'Généralités',
  '1': 'Philosophie et psychologie',
  '2': 'Religion',
  '3': 'Sciences sociales',
  '4': 'Langues',
  '5': 'Sciences',
  '6': 'Techniques',
  '7': 'Arts et loisirs',
  '8': 'Littérature',
  '9': 'Histoire et géographie',
}

const decode = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&')

/** Champs UNIMARC d'une notice : étiquette -> liste de [code, valeur][]. */
function fields(xml: string): Map<string, [string, string][][]> {
  const out = new Map<string, [string, string][][]>()
  for (const m of xml.matchAll(/<(?:\w+:)?datafield\b[^>]*\btag="(\d{3})"[^>]*>([\s\S]*?)<\/(?:\w+:)?datafield>/g)) {
    const subs = [...m[2].matchAll(/<(?:\w+:)?subfield\b[^>]*\bcode="(.)"[^>]*>([\s\S]*?)<\/(?:\w+:)?subfield>/g)].map(
      (s) => [s[1], decode(s[2]).trim()] as [string, string],
    )
    out.set(m[1], [...(out.get(m[1]) ?? []), subs])
  }
  return out
}

/** Genre (forme 608, sinon classe Dewey 676) et thèmes (sujets Rameau 600 à 607) d'une notice BnF. */
export function parseBnf(xml: string): Extra {
  if (!/numberOfRecords>\s*[1-9]/.test(xml)) return {}
  const f = fields(xml)
  const extra: Extra = {}
  const form = f.get('608')?.[0]?.find(([c]) => c === 'a')?.[1]
  const dewey = f.get('676')?.[0]?.find(([c]) => c === 'a')?.[1]
  if (form) extra.genre = form
  else if (dewey && DEWEY[dewey[0]]) extra.genre = DEWEY[dewey[0]]
  const themes: string[] = []
  for (const tag of ['600', '601', '602', '604', '605', '606', '607'])
    for (const subs of f.get(tag) ?? []) {
      // sujet principal et subdivisions (« Civilisation -- Histoire »), comme dans le catalogue
      const parts = subs.filter(([c]) => 'abxyz'.includes(c)).map(([, v]) => v)
      const t = parts.join(' -- ').trim()
      if (t) themes.push(t)
    }
  const uniq = [...new Set(themes)].slice(0, 10)
  if (uniq.length) extra.themes = uniq
  return extra
}

/** Sujets d'Open Library (en anglais, souvent bruts) : utilisés seulement si la BnF n'a rien. */
export function parseOpenLibrary(json: unknown, isbn13: string): Extra {
  const rec = (json as Record<string, { subjects?: { name?: string }[] }>)?.[`ISBN:${isbn13}`]
  const themes = (rec?.subjects ?? [])
    .map((s) => s?.name?.trim() ?? '')
    .filter((s) => s && s.length <= 60 && !/^(accessible|protected|in library|lending|open library|nyt:)/i.test(s))
  const uniq = [...new Set(themes)].slice(0, 8)
  return uniq.length ? { themes: uniq } : {}
}
