/**
 * Persistent, metadata-only file ownership log.
 *
 * Layout: <DSH_HOME>/session-file-delete/ownership/<workspace-key>.jsonl
 *
 * One JSON object per line:
 *   { t: epochMs, w: absolute workspace root, p: relative path,
 *     s: session id, o: "c" | "m" | "d", z: bytes, h: sha256 | "" }
 *
 * It stores no file contents. The log is used only for sessions that ran
 * while this plugin's watcher was active; historical sessions continue to use
 * the read-only session-log/time-window fallback.
 */

import { createHash, randomBytes } from 'node:crypto'
import {
  appendFile, lstat, mkdir, readFile, readdir, rename, unlink, writeFile,
} from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { resolveArtifacts } from './attribution.js'
import { normalizePath, pathKey } from './paths.js'

export const OWNERSHIP_HASH_LIMIT_BYTES = 2 * 1024 * 1024

export function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex')
}

function normalizeRel(value) {
  if (typeof value !== 'string') return ''
  const text = value.replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/\/{2,}/g, '/')
  if (text === '' || text.startsWith('/') || /^[A-Za-z]:/.test(text)) return ''
  if (text.split('/').some((part) => part === '..' || part === '')) return ''
  return text
}

function normalizeRecord(raw, hintRoot) {
  if (raw === null || typeof raw !== 'object') return null
  const root = normalizePath(typeof raw.w === 'string' && raw.w !== '' ? raw.w : hintRoot)
  const rel = normalizeRel(raw.p)
  const sessionId = typeof raw.s === 'string' ? raw.s : ''
  if (root === '' || rel === '' || sessionId === '') return null
  const op = raw.o === 'c' || raw.o === 'm' || raw.o === 'd' ? raw.o : null
  if (op === null) return null
  return {
    t: Number.isFinite(Number(raw.t)) ? Number(raw.t) : 0,
    w: root,
    p: rel,
    s: sessionId,
    o: op,
    z: Number.isFinite(Number(raw.z)) ? Math.max(0, Number(raw.z)) : 0,
    h: typeof raw.h === 'string' ? raw.h : '',
  }
}

function parseLines(text, hintRoot) {
  const out = []
  for (const line of String(text).split(/\r?\n/)) {
    if (line.trim() === '') continue
    try {
      const record = normalizeRecord(JSON.parse(line), hintRoot)
      if (record !== null) out.push(record)
    } catch {
      /* a torn final line or foreign text is ignored */
    }
  }
  return out
}

function freshState(root) {
  return {
    root,
    /** lower-case relative path -> last record for that path */
    lastByPath: new Map(),
    /** lower-case relative path -> Set(session ids that touched it) */
    touchedByPath: new Map(),
    /** lower-case relative path -> Set(session ids that created it) */
    creatorsByPath: new Map(),
  }
}

export class OwnershipStore {
  constructor({ dshHome }) {
    this.home = normalizePath(dshHome)
    this.directory = join(this.home, 'session-file-delete', 'ownership')
    this.states = new Map()
    this.loadedFiles = new Set()
    this.retired = new Set()
  }

  fileFor(root) {
    const key = sha256Hex(pathKey(root)).slice(0, 16)
    return join(this.directory, `${key}.jsonl`)
  }

  retiredSet() {
    return this.retired
  }

  isRetired(sessionId) {
    return this.retired.has(String(sessionId))
  }

  applyRecord(state, record) {
    const key = record.p.toLowerCase()
    state.lastByPath.set(key, record)
    let touched = state.touchedByPath.get(key)
    if (touched === undefined) {
      touched = new Set()
      state.touchedByPath.set(key, touched)
    }
    touched.add(record.s)
    if (record.o === 'c') {
      let creators = state.creatorsByPath.get(key)
      if (creators === undefined) {
        creators = new Set()
        state.creatorsByPath.set(key, creators)
      }
      creators.add(record.s)
    }
  }

  stateFor(root) {
    const normalized = normalizePath(root)
    const key = pathKey(normalized)
    let state = this.states.get(key)
    if (state === undefined) {
      state = freshState(normalized)
      this.states.set(key, state)
    }
    return state
  }

  async loadRoot(root) {
    const normalized = normalizePath(root)
    const key = pathKey(normalized)
    const existing = this.states.get(key)
    const file = this.fileFor(normalized)
    if (existing !== undefined && this.loadedFiles.has(file)) return existing
    const state = existing ?? freshState(normalized)
    let text = ''
    try {
      text = await readFile(file, 'utf8')
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    if (text !== '') {
      for (const record of parseLines(text, normalized)) this.applyRecord(state, record)
    }
    this.states.set(key, state)
    this.loadedFiles.add(file)
    return state
  }

  async loadAll() {
    let names = []
    try {
      names = await readdir(this.directory)
    } catch (error) {
      if (error?.code === 'ENOENT') return
      throw error
    }
    for (const name of names) {
      if (!name.endsWith('.jsonl')) continue
      const file = join(this.directory, name)
      if (this.loadedFiles.has(file)) continue
      let text = ''
      try {
        text = await readFile(file, 'utf8')
      } catch {
        continue
      }
      const records = parseLines(text, '')
      if (records.length === 0) {
        this.loadedFiles.add(file)
        continue
      }
      // A file is written for one workspace root. If it carries multiple
      // roots (hand-edited log), apply each record to its own root.
      for (const record of records) this.applyRecord(this.stateFor(record.w), record)
      this.loadedFiles.add(file)
    }
  }

  /** Last ownership record for one workspace-relative path, if any. */
  async lastRecord(root, rel) {
    const normalizedRel = normalizeRel(rel)
    if (normalizedRel === '') return undefined
    const state = await this.loadRoot(root)
    return state.lastByPath.get(normalizedRel.toLowerCase())
  }

  async append(root, records) {
    if (!Array.isArray(records) || records.length === 0) return
    const state = await this.loadRoot(root)
    const normalized = records
      .map((record) => normalizeRecord({ ...record, w: state.root }, state.root))
      .filter((record) => record !== null && !this.retired.has(record.s))
    if (normalized.length === 0) return
    const file = this.fileFor(state.root)
    await mkdir(dirname(file), { recursive: true })
    const text = `${normalized.map((record) => JSON.stringify(record)).join('\n')}\n`
    await appendFile(file, text, 'utf8')
    for (const record of normalized) this.applyRecord(state, record)
  }

  /**
   * Files this plugin's watcher saw being created by the member session tree.
   * Files touched by any session outside the tree, or whose current size/hash
   * no longer matches the last recorded state, are not returned as deletable.
   */
  async discoverCandidates({
    memberIds,
    extraExcludes = [],
    dshHome,
    protectPackages = true,
  }) {
    const members = new Set((Array.isArray(memberIds) ? memberIds : []).map(String))
    const files = []
    const skipped = []
    if (members.size === 0) return { files, skipped }
    await this.loadAll()
    const seen = new Set()
    for (const state of this.states.values()) {
      for (const [key, last] of state.lastByPath) {
        if (last.o === 'd') continue
        const creators = state.creatorsByPath.get(key)
        if (creators === undefined || ![...creators].some((id) => members.has(id))) continue
        const touched = state.touchedByPath.get(key)
        if (touched !== undefined && [...touched].some((id) => !members.has(id))) {
          skipped.push({ path: join(state.root, ...last.p.split('/')), reason: 'touched-by-another-session' })
          continue
        }
        const abs = join(state.root, ...last.p.split('/'))
        const resolved = await resolveArtifacts({
          candidates: new Map([[abs, { tool: 'log' }]]),
          cwd: state.root,
          sessionRoot: undefined,
          extraExcludes,
          dshHome,
          protectPackages,
        })
        skipped.push(...resolved.skipped)
        for (const file of resolved.files) {
          const fileKey = pathKey(file.path)
          if (seen.has(fileKey)) continue
          let info
          try {
            info = await lstat(file.path, { bigint: true })
          } catch {
            continue
          }
          if (last.z > 0 && Number(info.size) !== Number(last.z)) {
            skipped.push({ path: file.path, reason: 'changed-since-ownership-log' })
            continue
          }
          if (last.h !== '') {
            let hash = ''
            try {
              hash = sha256Hex(await readFile(file.path))
            } catch {
              skipped.push({ path: file.path, reason: 'unreadable' })
              continue
            }
            if (hash !== last.h) {
              skipped.push({ path: file.path, reason: 'changed-since-ownership-log' })
              continue
            }
          }
          seen.add(fileKey)
          files.push({ ...file, tool: 'log' })
        }
      }
    }
    files.sort((left, right) => (left.display < right.display ? -1 : left.display > right.display ? 1 : 0))
    return { files, skipped }
  }

  /** Drop every ownership record for sessions that were just deleted. */
  async removeSessions(sessionIds) {
    const ids = new Set((Array.isArray(sessionIds) ? sessionIds : []).map(String))
    if (ids.size === 0) return 0
    for (const id of ids) this.retired.add(id)
    await this.loadAll()
    let removed = 0
    for (const state of [...this.states.values()]) {
      const file = this.fileFor(state.root)
      let text = ''
      try {
        text = await readFile(file, 'utf8')
      } catch {
        continue
      }
      const lines = text.split(/\r?\n/).filter((line) => line.trim() !== '')
      const kept = []
      for (const line of lines) {
        try {
          const raw = JSON.parse(line)
          if (ids.has(String(raw?.s))) {
            removed += 1
            continue
          }
        } catch {
          continue
        }
        kept.push(line)
      }
      if (kept.length === lines.length) continue
      if (kept.length === 0) {
        await unlink(file).catch(() => undefined)
        this.loadedFiles.delete(file)
        this.states.delete(pathKey(state.root))
        continue
      }
      const rebuilt = freshState(state.root)
      for (const record of parseLines(kept.join('\n'), state.root)) this.applyRecord(rebuilt, record)
      const temp = `${file}.${randomBytes(4).toString('hex')}.tmp`
      await writeFile(temp, `${kept.join('\n')}\n`, 'utf8')
      await rename(temp, file)
      this.states.set(pathKey(state.root), rebuilt)
    }
    return removed
  }
}
