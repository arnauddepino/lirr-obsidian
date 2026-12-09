// Lirr pour Obsidian : une fiche de lecture par livre commencé dans Lirr, tenue à jour avec
// les surlignages. Le plugin lit le serveur Lirr ; il n'y écrit jamais.

import { App, Notice, Plugin, PluginSettingTab, Setting, TFile, normalizePath, requestUrl, stringifyYaml } from 'obsidian'
import { bnfUrl, parseBnf } from './enrich.ts'
import {
  frontmatterPatch,
  isStarted,
  newNoteBody,
  noteName,
  splitFrontmatter,
  updateQuotes,
  type BookInfo,
  type Extra,
  type LirrAnnotation,
  type LirrBook,
} from './note.ts'

interface Settings {
  url: string
  key: string // clé propre à cet appareil, obtenue avec un code de connexion Lirr
  name: string // personne connectée (affichage)
  folder: string
  enabled: boolean
  startDelaySec: number
  intervalMin: number
  enriched: Record<string, true> // livres déjà complétés par la BnF / Open Library
  covers: Record<string, number> // version de couverture déjà enregistrée dans le coffre
  baseCreated: boolean // bibliothèque en cartes déjà proposée (on ne la recrée pas si le lecteur l'a supprimée)
}

const DEFAULTS: Settings = {
  url: 'https://lecture.arnaudorsatelli.com',
  key: '',
  name: '',
  folder: 'Lectures',
  enabled: true,
  startDelaySec: 30,
  intervalMin: 5,
  enriched: {},
  covers: {},
  baseCreated: false,
}

/**
 * Bibliothèque en cartes (Bases, intégré à Obsidian) : une carte par fiche, avec sa couverture ;
 * un clic ouvre la fiche. Créée une fois ; le lecteur l'arrange ensuite comme il veut.
 */
const LIBRARY_BASE = `filters:
  and:
    - file.hasProperty("lirr")
views:
  - type: cards
    name: Couvertures
    groupBy:
      property: note.statut
      direction: ASC
    order:
      - note.titre
      - note.auteur
      - note.progression
    sort:
      - property: note.debut
        direction: DESC
    image: note.couverture
    imageAspectRatio: 1.5
    cardSize: 150
  - type: table
    name: Tableau
    order:
      - note.titre
      - note.auteur
      - note.genre
      - note.statut
      - note.progression
      - note.debut
      - note.fin
    sort:
      - property: note.debut
        direction: DESC
`

interface CatalogEntry {
  id: string
  title: string
  author: string
  meta?: BookInfo
  cover?: number
}

interface SyncData {
  books: LirrBook[]
  annotations: LirrAnnotation[]
  catalog?: CatalogEntry[]
}

export default class LirrPlugin extends Plugin {
  settings: Settings = { ...DEFAULTS }
  private running = false
  private timer: number | null = null
  private status = 'Pas encore lancé'

  async onload() {
    this.settings = { ...DEFAULTS, ...(await this.loadData()) }
    this.addSettingTab(new LirrSettingTab(this.app, this))
    this.addCommand({ id: 'mettre-a-jour', name: 'Mettre à jour les fiches de lecture maintenant', callback: () => this.run(true) })
    // On laisse d'abord la synchronisation du coffre (LiveSync) rapatrier les fiches existantes :
    // une fiche créée trop tôt pourrait l'être aussi sur un autre appareil.
    this.app.workspace.onLayoutReady(() => {
      window.setTimeout(() => this.run(false), this.settings.startDelaySec * 1000)
      this.schedule()
    })
  }

  onunload() {
    if (this.timer) window.clearInterval(this.timer)
  }

  schedule() {
    if (this.timer) window.clearInterval(this.timer)
    this.timer = window.setInterval(() => this.run(false), Math.max(1, this.settings.intervalMin) * 60_000)
    this.registerInterval(this.timer)
  }

  async save() {
    await this.saveData(this.settings)
  }

  getStatus() {
    return this.status
  }

  // ---------------------------------------------------------------- serveur Lirr

  private async api(path: string, init: { method?: string; body?: unknown } = {}) {
    const r = await requestUrl({
      url: `${this.settings.url.replace(/\/+$/, '')}${path}`,
      method: init.method ?? 'GET',
      headers: { Authorization: `Bearer ${this.settings.key}`, 'Content-Type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      throw: false,
    })
    if (r.status === 401) throw new Error('Clé refusée par Lirr : reconnecte cet appareil avec un nouveau code')
    if (r.status >= 400) throw new Error(`Lirr répond ${r.status}${r.text ? ` : ${r.text.slice(0, 120)}` : ''}`)
    return r
  }

  /** Connexion avec un code court créé dans Lirr (Synchro > Connecter un autre de mes appareils). */
  async redeem(code: string) {
    const r = await requestUrl({
      url: `${this.settings.url.replace(/\/+$/, '')}/api/redeem`,
      method: 'POST',
      body: JSON.stringify({ code }),
      throw: false,
    })
    if (r.status !== 200) throw new Error(r.text || `Erreur ${r.status}`)
    const { key, name } = r.json as { key: string; name: string }
    this.settings.key = key
    this.settings.name = name
    await this.save()
    return name
  }

  // ---------------------------------------------------------------- passage complet

  async run(manual: boolean) {
    if (this.running) return
    if (!this.settings.key) {
      this.status = 'Non connecté à Lirr'
      if (manual) new Notice('Lirr : connecte d’abord cet appareil dans les réglages du plugin.')
      return
    }
    if (!this.settings.enabled && !manual) return
    this.running = true
    let created = 0
    let updated = 0
    try {
      // Tout l'état de la bibliothèque, à chaque passage : simple et sans risque d'oubli
      const data = (await this.api('/api/sync', { method: 'POST', body: { since: 0, catalogRev: 0 } })).json as SyncData
      const catalog = new Map((data.catalog ?? []).map((e) => [e.id, e]))
      const anns = new Map<string, LirrAnnotation[]>()
      for (const a of data.annotations) if (a.kind === 'highlight') anns.set(a.bookId, [...(anns.get(a.bookId) ?? []), a])
      const notes = this.indexNotes()
      await this.ensureLibrary()

      for (const b of data.books) {
        if (b.deleted) continue
        const list = anns.get(b.id) ?? []
        let file = notes.get(b.id)
        let fresh = false
        if (!file) {
          if (!isStarted(b, list)) continue
          file = await this.createNote(b, catalog.get(b.id))
          fresh = true
          created++
        }
        if ((await this.updateNote(file, b, catalog.get(b.id), list, fresh)) && !fresh) updated++
      }
      this.status = `Dernière mise à jour : ${new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`
      if (manual || created) new Notice(`Lirr : ${created ? `${created} fiche(s) créée(s), ` : ''}${updated} mise(s) à jour.`)
    } catch (e) {
      this.status = `Erreur : ${(e as Error).message}`
      console.error('Lirr', e)
      if (manual) new Notice(`Lirr : ${(e as Error).message}`)
    } finally {
      this.running = false
    }
  }

  /** Fiches existantes, retrouvées par leur propriété « lirr » (où qu'elles soient rangées et quel que soit leur nom). */
  private indexNotes(): Map<string, TFile> {
    const map = new Map<string, TFile>()
    for (const f of this.app.vault.getMarkdownFiles()) {
      const id = this.app.metadataCache.getFileCache(f)?.frontmatter?.lirr
      if (typeof id === 'string' && /^[0-9a-f]{16}$/.test(id) && !map.has(id)) map.set(id, f)
    }
    return map
  }

  private async ensureLibrary() {
    if (this.settings.baseCreated) return
    const folder = normalizePath(this.settings.folder || 'Lectures')
    const path = normalizePath(`${folder}/Bibliothèque.base`)
    await this.ensureFolder(folder)
    if (!this.app.vault.getAbstractFileByPath(path)) await this.app.vault.create(path, LIBRARY_BASE)
    this.settings.baseCreated = true
    await this.save()
  }

  private async ensureFolder(path: string) {
    if (!this.app.vault.getAbstractFileByPath(path)) await this.app.vault.createFolder(path).catch(() => {})
  }

  private async createNote(b: LirrBook, entry: CatalogEntry | undefined): Promise<TFile> {
    const folder = normalizePath(this.settings.folder || 'Lectures')
    await this.ensureFolder(folder)
    const coverPath = await this.saveCover(b.id, entry)
    // le résumé n'est pas dans le catalogue (trop long) : on le demande à part
    let info = entry?.meta
    try {
      const full = (await this.api(`/api/meta/${b.id}`)).json as { meta: BookInfo | null }
      if (full.meta) info = full.meta
    } catch {
      // pas grave : la fiche se complétera au passage suivant
    }
    const extra = await this.enrich(b.id, info, true)
    const fm = frontmatterPatch({}, b, info, extra, coverPath)
    const content = `---\n${stringifyYaml(fm)}---\n${newNoteBody({ description: info?.description })}`

    let path = normalizePath(`${folder}/${noteName(b)}.md`)
    for (let n = 2; ; n++) {
      const existing = this.app.vault.getAbstractFileByPath(path)
      if (!existing) break
      // une fiche de ce livre déjà là (arrivée par la synchronisation à l'instant) : on la reprend
      if (existing instanceof TFile && this.app.metadataCache.getFileCache(existing)?.frontmatter?.lirr === b.id) return existing
      path = normalizePath(`${folder}/${noteName(b)} (${n}).md`)
    }
    return this.app.vault.create(path, content)
  }

  /** Renvoie true si la fiche a été modifiée. */
  private async updateNote(file: TFile, b: LirrBook, entry: CatalogEntry | undefined, anns: LirrAnnotation[], fresh: boolean): Promise<boolean> {
    let changed = false
    const coverPath = await this.saveCover(b.id, entry)
    // 1. Corps : citations
    const { body } = splitFrontmatter(await this.app.vault.read(file))
    if (updateQuotes(body, anns) !== body) {
      // relecture au moment d'écrire : si la fiche a changé entre-temps (frappe, synchro), on recalcule
      await this.app.vault.process(file, (current) => {
        const parts = splitFrontmatter(current)
        return parts.front + updateQuotes(parts.body, anns)
      })
      changed = true
    }
    // 2. Propriétés : seulement s'il y a quelque chose à changer (une fiche toute neuve les a déjà)
    if (fresh) return changed
    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter ?? {}
    const extra = await this.enrich(b.id, entry?.meta)
    const patch = frontmatterPatch(fm, b, entry?.meta, extra, coverPath)
    if (Object.keys(patch).length) {
      await this.app.fileManager.processFrontMatter(file, (f) => {
        // même règle que frontmatterPatch, appliquée aux propriétés telles qu'elles sont à l'instant
        Object.assign(f, frontmatterPatch(f, b, entry?.meta, extra, coverPath))
      })
      changed = true
    }
    return changed
  }

  /** Couverture enregistrée dans le coffre (une fois par version), ou undefined si le livre n'en a pas. */
  private async saveCover(id: string, entry: CatalogEntry | undefined): Promise<string | undefined> {
    if (!entry?.cover) return undefined
    const folder = normalizePath(`${this.settings.folder || 'Lectures'}/Couvertures`)
    const existing = ['jpg', 'png', 'gif', 'webp'].map((e) => normalizePath(`${folder}/${id}.${e}`)).find((p) => this.app.vault.getAbstractFileByPath(p))
    if (existing && this.settings.covers[id] === entry.cover) return existing
    try {
      const r = await this.api(`/api/covers/${id}`)
      const type = (r.headers['content-type'] ?? r.headers['Content-Type'] ?? '').split(';')[0]
      const ext = { 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' }[type] ?? 'jpg'
      const path = normalizePath(`${folder}/${id}.${ext}`)
      await this.ensureFolder(folder)
      const file = this.app.vault.getAbstractFileByPath(path)
      if (file instanceof TFile) await this.app.vault.modifyBinary(file, r.arrayBuffer)
      else await this.app.vault.createBinary(path, r.arrayBuffer)
      this.settings.covers[id] = entry.cover
      await this.save()
      return path
    } catch {
      return existing
    }
  }

  /**
   * Genre et thèmes d'après l'ISBN (BnF), une seule fois par livre ; toujours à la création d'une
   * fiche (une fiche supprimée puis recréée est complétée à nouveau).
   */
  private enrichCache = new Map<string, Extra>()
  private async enrich(id: string, info: BookInfo | undefined, force = false): Promise<Extra | undefined> {
    if (this.enrichCache.has(id)) return this.enrichCache.get(id)
    if ((this.settings.enriched[id] && !force) || !info?.isbn) return undefined
    let extra: Extra = {}
    try {
      extra = parseBnf((await requestUrl({ url: bnfUrl(info.isbn), throw: false })).text)
    } catch {
      return undefined // hors ligne : on réessaiera
    }
    this.enrichCache.set(id, extra)
    this.settings.enriched[id] = true
    await this.save()
    return extra
  }
}

class LirrSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: LirrPlugin) {
    super(app, plugin)
  }

  display() {
    const { containerEl: el } = this
    const s = this.plugin.settings
    el.empty()

    new Setting(el).setName('Connexion à Lirr').setHeading()
    new Setting(el)
      .setName('Adresse du serveur')
      .addText((t) =>
        t.setValue(s.url).onChange(async (v) => {
          s.url = v.trim()
          await this.plugin.save()
        }),
      )
    let code = ''
    new Setting(el)
      .setName(s.key ? `Connecté : ${s.name || 'oui'}` : 'Non connecté')
      .setDesc('Dans Lirr : Synchro, puis « Connecter un autre de mes appareils ». Saisis le code affiché (ex. K7MP-Q2XR). Chaque appareil a son propre code.')
      .addText((t) => t.setPlaceholder('Code de connexion').onChange((v) => (code = v)))
      .addButton((b) =>
        b.setButtonText('Connecter').onClick(async () => {
          try {
            const name = await this.plugin.redeem(code)
            new Notice(`Lirr : connecté (${name})`)
            this.display()
            this.plugin.run(true)
          } catch (e) {
            new Notice(`Lirr : ${(e as Error).message}`)
          }
        }),
      )

    new Setting(el).setName('Fiches de lecture').setHeading()
    new Setting(el)
      .setName('Dossier')
      .setDesc('Les fiches et leurs couvertures (sous-dossier Couvertures). Une fiche déplacée ailleurs reste reconnue.')
      .addText((t) =>
        t.setValue(s.folder).onChange(async (v) => {
          s.folder = v.trim() || 'Lectures'
          await this.plugin.save()
        }),
      )
    new Setting(el)
      .setName('Mettre à jour automatiquement sur cet appareil')
      .addToggle((t) =>
        t.setValue(s.enabled).onChange(async (v) => {
          s.enabled = v
          await this.plugin.save()
        }),
      )
    new Setting(el)
      .setName('Intervalle (minutes)')
      .addSlider((sl) =>
        sl
          .setLimits(1, 60, 1)
          .setValue(s.intervalMin)
          .setDynamicTooltip()
          .onChange(async (v) => {
            s.intervalMin = v
            await this.plugin.save()
            this.plugin.schedule()
          }),
      )
    new Setting(el)
      .setName('Mettre à jour maintenant')
      .setDesc(this.plugin.getStatus())
      .addButton((b) => b.setButtonText('Lancer').onClick(() => this.plugin.run(true)))
  }
}
