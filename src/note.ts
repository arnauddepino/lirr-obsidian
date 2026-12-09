// Contenu des fiches de lecture : création, citations, propriétés.
// Module pur (aucune dépendance à Obsidian), testé à part.
//
// Règle d'or : le plugin ne touche qu'à ce qui lui appartient.
//   - les propriétés qu'il gère (voir ALWAYS et ONCE) ;
//   - les blocs de citation, chacun délimité par sa ligne « > [!quote] » et son identifiant « ^lirr-… »
//     (en fin de dernière ligne de la citation ; les fiches d'avant la 0.4 l'avaient sur sa propre ligne).
// Tout le reste (pourquoi je lis, concepts, réflexions sous les citations, autres sections)
// appartient au lecteur et n'est jamais modifié.

export interface LirrBook {
  id: string
  title: string
  author: string
  progress: number
  finished?: boolean
  deleted?: boolean
  addedAt?: number
  lastReadAt?: number
}

export interface LirrAnnotation {
  id: string
  bookId: string
  kind: 'highlight' | 'bookmark'
  text: string
  note: string
  chapter: string
  page?: string // page imprimée du PDF d'origine (livres convertis depuis un PDF), ex. « 70-71 »
  progress: number
  color?: string
  createdAt: number
  updatedAt: number
  deleted?: boolean
}

export interface BookInfo {
  isbn?: string
  subtitle?: string
  subjects?: string[]
  publisher?: string
  language?: string
  published?: string
  series?: string
  seriesIndex?: number
  description?: string
}

/** Livre « commencé » : une page tournée, un surlignage, ou terminé. */
export const isStarted = (b: LirrBook, anns: LirrAnnotation[]) =>
  !b.deleted && ((b.progress ?? 0) >= 0.01 || !!b.finished || anns.some((a) => isQuote(a) && !a.deleted))

/** Seuls les surlignages avec du texte deviennent des citations (pas les signets). */
export const isQuote = (a: LirrAnnotation) => a.kind === 'highlight' && !!a.text?.trim()

// ------------------------------------------------------------------ nom de fichier

/**
 * Auteur(s) lisible(s) : « Bradbury,Ray » devient « Ray Bradbury », « Harari, Yuval Noah »
 * devient « Yuval Noah Harari ». Plusieurs auteurs séparés par « ; » ou « & » restent séparés.
 */
export function authorName(raw: string): string {
  return (raw ?? '')
    .split(/\s*(?:;|&)\s*/)
    .map((a) => {
      const parts = a.split(',').map((x) => x.trim()).filter(Boolean)
      return parts.length === 2 ? `${parts[1]} ${parts[0]}` : a.trim()
    })
    .filter(Boolean)
    .join(', ')
}

/** Année de parution (« 2006-03-01T23:00:00+00:00 » devient « 2006 »). */
export const year = (published: string | undefined) => /\b(1\d{3}|20\d{2})\b/.exec(published ?? '')?.[1]

/** Résumé sans liens de boutique ni adresses web. */
export const cleanDescription = (d: string | undefined) =>
  (d ?? '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s+([.,;:!?])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim()

/** « Auteur - Titre », sans les caractères interdits dans un nom de fichier ou un lien Obsidian. */
export function noteName(b: Pick<LirrBook, 'title' | 'author'>): string {
  const clean = (s: string) =>
    (s ?? '')
      .replace(/[\\/:*?"<>|#^[\]]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  const title = clean(b.title) || 'Sans titre'
  const author = clean(authorName(b.author).split(', ')[0] ?? '') // premier auteur seulement
  return (author ? `${author} - ${title}` : title).slice(0, 120).trim()
}

// ------------------------------------------------------------------ citations

const QUOTE_HEAD = /^> \[!quote\][+-]?/
const ID_LINE = /^\^(lirr-[a-z0-9]+)\s*$/ // ancien format : identifiant seul sur sa ligne, sous la citation
const ID_INLINE = /^>.*\s\^(lirr-[a-z0-9]+)\s*$/ // format actuel : en fin de dernière ligne de la citation
const HEADING = /^(#{1,6})\s/

/** Identifiant de bloc Obsidian d'un surlignage (stable : tiré de son identifiant Lirr). */
export const blockId = (annotationId: string) =>
  `lirr-${annotationId.replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 12)}`

/**
 * Lignes d'une citation, de l'en-tête « > [!quote] » à sa dernière ligne, qui se termine par
 * l'identifiant « ^lirr-… ». Placé dans le callout, il reste caché en Live Preview comme en Lecture
 * (sur sa propre ligne, Obsidian l'affichait en Live Preview).
 */
export function renderQuote(a: LirrAnnotation, removed = false): string[] {
  // la page d'origine quand on la connaît (pour citer le livre), sinon la progression
  const at = a.page?.trim() ? `p. ${a.page.trim()}` : `${Math.round((a.progress ?? 0) * 100)} %`
  const where = [a.chapter?.trim(), at].filter(Boolean).join(' · ')
  const head = removed ? `> [!quote]- Retiré de Lirr · ${where}` : `> [!quote] ${where}`
  const body = a.text.trim().split(/\r?\n/).map((l) => (l.trim() ? `> ${l.trim()}` : '>'))
  const lines = [head, ...body]
  const note = a.note?.trim()
  if (note) lines.push('>', ...`**Note Lirr :** ${note}`.split(/\r?\n/).map((l) => (l.trim() ? `> ${l.trim()}` : '>')))
  lines[lines.length - 1] += ` ^${blockId(a.id)}`
  return lines
}

interface Block {
  id: string
  start: number // ligne « > [!quote] »
  end: number // ligne qui porte « ^lirr-… »
}

/** Blocs de citation gérés par le plugin, dans l'ordre du texte. */
function findBlocks(lines: string[]): Block[] {
  const blocks: Block[] = []
  for (let i = 0; i < lines.length; i++) {
    const inline = ID_INLINE.exec(lines[i])
    const m = inline ?? ID_LINE.exec(lines[i])
    if (!m) continue
    let j = inline ? i : i - 1
    while (j >= 0 && !lines[j].trim()) j--
    // on remonte la citation jusqu'à son en-tête ; une citation écrite par le lecteur juste
    // au-dessus (sans ligne vide) reste à lui
    let start = -1
    for (let k = j; k >= 0 && lines[k].startsWith('>'); k--) {
      if (QUOTE_HEAD.test(lines[k])) {
        start = k
        break
      }
    }
    if (start >= 0) blocks.push({ id: m[1], start, end: i })
  }
  return blocks
}

/** Fin (incluse) de la zone du lecteur sous un bloc : jusqu'au bloc suivant ou au prochain titre. */
function regionEnd(lines: string[], from: number, nextStart: number | undefined): number {
  const limit = nextStart ?? lines.length
  for (let i = from; i < limit; i++) if (HEADING.test(lines[i])) return i - 1
  return limit - 1
}

/**
 * Une ligne vide après une citation : sans elle, Markdown rattacherait au callout la ligne écrite
 * juste dessous (réflexion du lecteur), par continuation paresseuse.
 */
function separate(lines: string[], at: number) {
  if (at < lines.length && lines[at].trim()) lines.splice(at, 0, '')
}

const before = (a: LirrAnnotation, b: LirrAnnotation) => a.progress - b.progress || a.createdAt - b.createdAt

/**
 * Met les citations du corps de la fiche en accord avec les surlignages de Lirr :
 * - citation modifiée dans Lirr : seules ses lignes sont réécrites ;
 * - surlignage supprimé : la citation disparaît si le lecteur n'a rien écrit dessous,
 *   sinon elle reste, marquée « Retiré de Lirr » ;
 * - nouveau surlignage : inséré à sa place dans l'ordre du livre, juste avant la citation
 *   suivante, pour que chaque réflexion reste sous sa citation.
 * Une citation déjà présente n'est jamais ajoutée une deuxième fois.
 */
export function updateQuotes(body: string, annotations: LirrAnnotation[]): string {
  let lines = body.split('\n')
  const byBlock = new Map(annotations.filter((a) => a.kind === 'highlight').map((a) => [blockId(a.id), a]))

  // 1. Citations existantes, du bas vers le haut (les lignes au-dessus ne bougent pas)
  const blocks = findBlocks(lines)
  for (let n = blocks.length - 1; n >= 0; n--) {
    const b = blocks[n]
    const a = byBlock.get(b.id)
    if (!a) continue // surlignage inconnu (pas encore synchronisé) : on n'y touche pas
    if (a.deleted || !a.text?.trim()) {
      const end = regionEnd(lines, b.end + 1, blocks[n + 1]?.start)
      const userWrote = lines.slice(b.end + 1, end + 1).some((l) => l.trim())
      if (userWrote) {
        const q = renderQuote(a, true)
        lines.splice(b.start, b.end - b.start + 1, ...q)
        separate(lines, b.start + q.length)
      } else {
        lines.splice(b.start, end - b.start + 1)
        // pas de double ligne vide là où était la citation
        if (b.start > 0 && !lines[b.start - 1]?.trim() && lines[b.start] !== undefined && !lines[b.start].trim()) lines.splice(b.start, 1)
      }
    } else {
      const fresh = renderQuote(a)
      const current = lines.slice(b.start, b.end + 1)
      if (current.join('\n') !== fresh.join('\n')) {
        lines.splice(b.start, b.end - b.start + 1, ...fresh)
        separate(lines, b.start + fresh.length)
      }
    }
  }

  // 2. Nouveaux surlignages, dans l'ordre du livre
  const present = new Set(findBlocks(lines).map((b) => b.id))
  const fresh = annotations.filter((a) => isQuote(a) && !a.deleted && !present.has(blockId(a.id))).sort(before)
  for (const a of fresh) {
    const quote = renderQuote(a)
    const blocksNow = findBlocks(lines)
    const next = blocksNow.find((b) => {
      const other = byBlock.get(b.id)
      return other && before(other, a) > 0
    })
    if (next) {
      const at = next.start
      const insert = [...quote, '']
      if (at > 0 && lines[at - 1].trim()) insert.unshift('')
      lines.splice(at, 0, ...insert)
    } else {
      lines = appendToQuotesSection(lines, quote)
    }
  }
  return lines.join('\n')
}

/** Ajoute une citation à la fin de la section « Citations » (créée si besoin). */
function appendToQuotesSection(lines: string[], quote: string[]): string[] {
  let h = lines.findIndex((l) => /^#{1,6}\s+Citations\s*$/i.test(l))
  if (h < 0) {
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
    lines.push('', '## Citations', '')
    h = lines.length - 2
  }
  const level = HEADING.exec(lines[h])![1].length
  let end = lines.length
  for (let i = h + 1; i < lines.length; i++) {
    const m = HEADING.exec(lines[i])
    if (m && m[1].length <= level) {
      end = i
      break
    }
  }
  // juste après le dernier contenu de la section ; les lignes vides qui suivaient sont remplacées
  // par une seule, avant le titre suivant ou en fin de fichier
  let at = end
  while (at - 1 > h && !lines[at - 1].trim()) at--
  lines.splice(at, end - at, '', ...quote, '')
  return lines
}

// ------------------------------------------------------------------ fiche complète

/**
 * Corps d'une nouvelle fiche (les propriétés sont posées à part). Ce que le lecteur écrit vient
 * en premier ; le résumé de l'éditeur, en bas, replié. La couverture n'est pas dans la note :
 * elle sert à la bibliothèque en cartes.
 */
export function newNoteBody(opts: { description?: string }): string {
  const parts = ['## Pourquoi je lis ce livre', '', '', '## Concepts', '', '- ', '', '## Citations', '']
  const description = cleanDescription(opts.description)
  if (description) parts.push('## À propos du livre', '', "> [!abstract]- Résumé de l'éditeur", ...description.split(/\r?\n/).map((l) => `> ${l}`), '')
  return parts.join('\n')
}

/** Sépare propriétés (YAML entre ---) et corps. */
export function splitFrontmatter(content: string): { front: string; body: string } {
  const m = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(content)
  return m ? { front: m[0], body: content.slice(m[0].length) } : { front: '', body: content }
}

// ------------------------------------------------------------------ propriétés

export interface Extra {
  genre?: string
  themes?: string[]
}

const empty = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)
const day = (t: number) => new Date(t).toISOString().slice(0, 10)

/**
 * Changements à apporter aux propriétés de la fiche. Deux familles :
 * - tenues à jour à chaque passage : lirr, statut, progression ;
 * - remplies une seule fois, si elles sont vides : tout le reste. Le lecteur peut donc les
 *   corriger (genre, thèmes…) sans que le plugin les réécrive.
 * Renvoie un objet vide quand il n'y a rien à changer (pas d'écriture inutile).
 */
export function frontmatterPatch(
  fm: Record<string, unknown>,
  b: LirrBook,
  info: BookInfo | undefined,
  extra: Extra | undefined,
  coverPath: string | undefined,
  now = Date.now(),
): Record<string, unknown> {
  const patch: Record<string, unknown> = {}
  const always = (k: string, v: unknown) => {
    if (JSON.stringify(fm[k]) !== JSON.stringify(v)) patch[k] = v
  }
  const once = (k: string, v: unknown) => {
    if (!empty(v) && empty(fm[k])) patch[k] = v
  }
  always('lirr', b.id)
  once('titre', info?.subtitle ? `${b.title} : ${info.subtitle}` : b.title)
  once('auteur', authorName(b.author))
  once('couverture', coverPath ? `[[${coverPath}]]` : undefined)
  once('isbn', info?.isbn)
  once('genre', extra?.genre)
  const themes = [...new Set([...(info?.subjects ?? []), ...(extra?.themes ?? [])])].slice(0, 12)
  once('themes', themes)
  once('editeur', info?.publisher)
  once('parution', year(info?.published))
  once('serie', info?.series ? (info.seriesIndex ? `${info.series} (${info.seriesIndex})` : info.series) : undefined)
  once('langue', info?.language)
  always('statut', b.finished ? 'terminé' : 'en cours')
  always('progression', Math.round((b.finished ? 1 : b.progress ?? 0) * 100))
  once('debut', day(now))
  if (b.finished) once('fin', day(b.lastReadAt || now))
  once('tags', ['lecture'])
  return patch
}
