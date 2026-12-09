// Obsidian simulé, juste assez pour faire tourner le plugin contre un vrai serveur Lirr.
import YAML from 'yaml'

export class TFile {
  constructor(public path: string) {}
  get basename() { return this.path.split('/').pop()!.replace(/\.md$/, '') }
}
export const normalizePath = (p: string) => p.replace(/\/+/g, '/').replace(/^\/|\/$/g, '')
export const stringifyYaml = (o: unknown) => YAML.stringify(o)
export class Notice { constructor(msg: string) { (globalThis as any).notices?.push(msg) } }
export class PluginSettingTab { constructor(public app: unknown, public plugin: unknown) {} }
export class Setting {}

export async function requestUrl(r: { url: string; method?: string; headers?: Record<string, string>; body?: string }) {
  const res = await fetch(r.url, { method: r.method ?? 'GET', headers: r.headers, body: r.body })
  const buf = await res.arrayBuffer()
  const text = new TextDecoder().decode(buf)
  const headers: Record<string, string> = {}
  res.headers.forEach((v, k) => (headers[k] = v))
  return { status: res.status, text, arrayBuffer: buf, headers, get json() { return JSON.parse(text) } }
}

const fmOf = (c: string) => {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(c)
  return m ? YAML.parse(m[1]) ?? {} : undefined
}

export class FakeApp {
  files = new Map<string, string | ArrayBuffer>()
  writes = 0
  vault = {
    getMarkdownFiles: () => [...this.files.keys()].filter((p) => p.endsWith('.md')).map((p) => new TFile(p)),
    getAbstractFileByPath: (p: string) => (this.files.has(p) || [...this.files.keys()].some((k) => k.startsWith(p + '/')) ? new TFile(p) : null),
    createFolder: async (_p: string) => {},
    create: async (p: string, c: string) => { this.files.set(p, c); this.writes++; return new TFile(p) },
    read: async (f: TFile) => this.files.get(f.path) as string,
    process: async (f: TFile, fn: (s: string) => string) => { const out = fn(this.files.get(f.path) as string); this.files.set(f.path, out); this.writes++; return out },
    createBinary: async (p: string, d: ArrayBuffer) => { this.files.set(p, d); this.writes++; return new TFile(p) },
    modifyBinary: async (f: TFile, d: ArrayBuffer) => { this.files.set(f.path, d); this.writes++ },
  }
  metadataCache = { getFileCache: (f: TFile) => ({ frontmatter: fmOf(this.files.get(f.path) as string) }) }
  fileManager = {
    processFrontMatter: async (f: TFile, fn: (o: any) => void) => {
      const c = this.files.get(f.path) as string
      const m = /^---\n([\s\S]*?)\n---\n/.exec(c)!
      const o = YAML.parse(m[1]) ?? {}
      fn(o)
      this.files.set(f.path, `---\n${YAML.stringify(o)}---\n${c.slice(m[0].length)}`)
      this.writes++
    },
  }
  workspace = { onLayoutReady: (_cb: () => void) => {} }
}

export class Plugin {
  stored: unknown = null
  constructor(public app: any, public manifest?: unknown) {}
  async loadData() { return this.stored }
  async saveData(d: unknown) { this.stored = JSON.parse(JSON.stringify(d)) }
  addSettingTab() {}
  addCommand() {}
  registerInterval() {}
}
export type App = FakeApp
