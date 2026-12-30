/**
 * Metadata-only workspace watcher for newly created files.
 *
 * It records path-level ownership for sessions that run while this watcher is
 * active. No file contents are copied; see ownership-store.js. When multiple
 * root conversations are running in one workspace, all of them are recorded
 * as owners, which makes the path shared and therefore non-deletable later.
 *
 * Changes made while DSH is not running are intentionally not observed; older
 * sessions use the read-only session-log fallback in attribution.js.
 */

import { readFile, lstat } from 'node:fs/promises'
import { realpathSync, statSync, watch } from 'node:fs'
import { resolve } from 'node:path'

import { OWNERSHIP_HASH_LIMIT_BYTES, sha256Hex } from './ownership-store.js'
import {
  insideOrSame, isFilesystemRoot, normalizePath, pathKey, pathsOverlap, relativeSlash, samePath,
} from './paths.js'
import { PRUNE_DIRS } from './shell.js'

export const DEBOUNCE_MS = 150
export const POLL_MS = 1000
export const SESSION_REFRESH_MS = 15_000
export const GRACE_SECONDS = 120
export const BIRTH_TOLERANCE_MS = 5000

/** Recent running sessions, with a grace period after they stop. */
export class Attribution {
  constructor(options = {}) {
    this.graceSeconds = typeof options.graceSeconds === 'function'
      ? options.graceSeconds
      : () => (options.graceSeconds ?? GRACE_SECONDS)
    this.now = typeof options.now === 'function' ? options.now : Date.now
    this.lastRunning = new Map()
    this.grace = new Map()
  }

  update(workspaceKey, runningIds) {
    const now = this.now()
    const current = new Set(Array.isArray(runningIds) ? runningIds.filter(Boolean) : [])
    const previous = this.lastRunning.get(workspaceKey) ?? new Set()
    let table = this.grace.get(workspaceKey)
    if (table === undefined) {
      table = new Map()
      this.grace.set(workspaceKey, table)
    }
    const graceMs = Math.max(0, Number(this.graceSeconds()) || 0) * 1000
    for (const id of previous) {
      if (!current.has(id)) table.set(id, now + graceMs)
    }
    for (const id of current) table.delete(id)
    this.lastRunning.set(workspaceKey, current)
  }

  ownersFor(workspaceKey, now = this.now()) {
    const running = this.lastRunning.get(workspaceKey)
    if (running !== undefined && running.size > 0) return [...running]
    const table = this.grace.get(workspaceKey)
    if (table === undefined) return []
    const out = []
    for (const [id, expiresAt] of table) {
      if (expiresAt > now) out.push(id)
      else table.delete(id)
    }
    return out
  }
}

function service(ctx, name) {
  try {
    return ctx?.get?.(name)
  } catch {
    return undefined
  }
}

function environmentResourcePaths(environments, environmentId) {
  if (environments === undefined || environments === null || typeof environmentId !== 'string' || environmentId === '') return []
  let environment
  try {
    if (typeof environments.require === 'function') environment = environments.require(environmentId)
    else if (typeof environments.get === 'function') environment = environments.get(environmentId)
  } catch {
    environment = undefined
  }
  if (environment === undefined || environment === null || !Array.isArray(environment.resources)) return []
  const out = []
  for (const resource of environment.resources) {
    if (resource?.kind === 'dir' && typeof resource.path === 'string' && resource.path !== '') out.push(resource.path)
  }
  return out
}

function normalizeWorkspace(raw, environments) {
  if (raw === null || typeof raw !== 'object') return null
  const environmentId = typeof raw.defaultEnvironmentId === 'string' ? raw.defaultEnvironmentId : null
  let roots = environmentResourcePaths(environments, environmentId)
  if (roots.length === 0 && typeof raw.path === 'string' && raw.path !== '') roots = [raw.path]
  return {
    id: String(raw.id ?? ''),
    roots: [...new Set(roots.map((p) => normalizePath(p)).filter(Boolean))],
    sessionIds: Array.isArray(raw.sessionIds) ? raw.sessionIds.map(String) : [],
    environmentId,
  }
}

async function listWorkspaces(ctx) {
  const registry = service(ctx, 'workspaceRegistry')
  if (registry === undefined || typeof registry.list !== 'function') return []
  let raw = []
  try {
    raw = registry.list() ?? []
  } catch {
    return []
  }
  const environments = registry.environments
  const out = []
  for (const item of Array.isArray(raw) ? raw : []) {
    const workspace = normalizeWorkspace(item, environments)
    if (workspace !== null) out.push(workspace)
  }
  return out
}

/** Walk root sessions from desktop/agent records to the subagent's root. */
export function resolveRootSessionId(byId, sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return ''
  let current = sessionId
  const seen = new Set([sessionId])
  for (let depth = 0; depth < 32; depth += 1) {
    const row = byId instanceof Map ? byId.get(current) : undefined
    if (row === undefined) break
    const parent = typeof row.parentSession === 'string' ? row.parentSession : ''
    if (row.origin !== 'subagent' || parent === '' || seen.has(parent)) break
    seen.add(parent)
    current = parent
  }
  return current
}

export class FileOwnershipWatcher {
  constructor({ ctx, store, pluginRoot, dshHome, logger }) {
    this.ctx = ctx
    this.store = store
    this.pluginRoot = normalizePath(pluginRoot)
    this.dshHome = normalizePath(dshHome)
    this.logger = logger
    this.startedAt = Date.now()
    this.watchers = new Map()
    this.attribution = new Attribution({ graceSeconds: () => GRACE_SECONDS })
    this.pollTimer = null
    this.sessionCache = { at: 0, byId: new Map() }
    this.sessionRefreshBusy = false
    this.sessionHandlers = []
    this.warned = new Set()
    this.closed = false
    this.recording = 0
  }

  warnOnce(key, message) {
    if (this.warned.has(key)) return
    this.warned.add(key)
    try {
      this.logger?.warn?.(`session-file-delete: ${message}`)
    } catch {
      /* logger is best effort */
    }
  }

  canonicalRoot(value) {
    if (typeof value !== 'string' || value.trim() === '') return ''
    let physical
    try {
      physical = normalizePath(realpathSync.native(normalizePath(value)))
      if (!statSync(physical).isDirectory()) return ''
    } catch {
      return ''
    }
    if (isFilesystemRoot(physical)) return ''
    if (insideOrSame(this.dshHome, physical) || samePath(this.dshHome, physical)) return ''
    if (insideOrSame(this.pluginRoot, physical) || samePath(this.pluginRoot, physical)) return ''
    return physical
  }

  async ensureWatcher(value) {
    if (this.closed) return
    const root = this.canonicalRoot(value)
    if (root === '') return
    const key = pathKey(root)
    if (this.watchers.has(key)) return
    for (const entry of this.watchers.values()) {
      if (insideOrSame(entry.root, root)) return
    }
    // A new broader root supersedes narrower watchers (for example a cwd
    // watcher that was opened before the workspace registry attached).
    for (const [otherKey, entry] of [...this.watchers]) {
      if (!insideOrSame(root, entry.root)) continue
      try { entry.watcher.close() } catch { /* already closed */ }
      if (entry.timer !== null) clearTimeout(entry.timer)
      this.watchers.delete(otherKey)
      this.attribution.lastRunning.delete(otherKey)
      this.attribution.grace.delete(otherKey)
    }
    let watcher
    try {
      watcher = watch(root, { recursive: true }, (eventType, filename) => {
        this.onFsEvent(key, filename)
      })
    } catch (error) {
      this.warnOnce(`watch:${key}`, `could not watch ${root}: ${error?.message ?? error}`)
      return
    }
    const entry = { root, watcher, pending: new Map(), timer: null }
    watcher.on('error', (error) => {
      this.warnOnce(`watch-error:${key}`, `watcher for ${root} failed: ${error?.message ?? error}`)
      try { watcher.close() } catch { /* ignore */ }
      if (this.watchers.get(key) === entry) this.watchers.delete(key)
    })
    this.watchers.set(key, entry)
  }

  onFsEvent(key, filename) {
    if (this.closed || filename === null || filename === undefined) return
    const entry = this.watchers.get(key)
    if (entry === undefined) return
    let relative
    try {
      relative = Buffer.isBuffer(filename) ? filename.toString('utf8') : String(filename)
    } catch {
      return
    }
    if (relative === '' || relative.includes('\0')) return
    const abs = resolve(entry.root, relative)
    if (!insideOrSame(entry.root, abs)) return
    entry.pending.set(pathKey(abs), abs)
    if (entry.timer !== null) clearTimeout(entry.timer)
    entry.timer = setTimeout(() => {
      entry.timer = null
      if (this.closed) return
      const paths = [...entry.pending.values()]
      entry.pending.clear()
      if (paths.length === 0) return
      this.recording += 1
      void this.recordBatch(entry.root, paths)
        .catch((error) => this.warnOnce(`record:${key}`, `ownership record failed: ${error?.message ?? error}`))
        .finally(() => { this.recording -= 1 })
    }, DEBOUNCE_MS)
    entry.timer.unref?.()
  }

  async refreshRoots() {
    for (const workspace of await listWorkspaces(this.ctx)) {
      for (const root of workspace.roots) await this.ensureWatcher(root)
    }
  }

  listAgents() {
    const agents = service(this.ctx, 'agents')
    if (agents === undefined || typeof agents.list !== 'function') return []
    try {
      return agents.list() ?? []
    } catch {
      return []
    }
  }

  async refreshSessionIndex(force = false) {
    if (this.sessionRefreshBusy) return
    const now = Date.now()
    if (!force && this.sessionCache.at > 0 && now - this.sessionCache.at < SESSION_REFRESH_MS) return
    this.sessionRefreshBusy = true
    try {
      const byId = new Map(this.sessionCache.byId)
      for (const agent of this.listAgents()) {
        const header = agent?.session?.header
        if (header?.id === undefined) continue
        byId.set(String(header.id), {
          origin: header.origin ?? null,
          parentSession: header.parentSession ?? null,
        })
      }
      try {
        const listed = await this.ctx.sessionPersistence?.list?.()
        for (const item of Array.isArray(listed) ? listed : []) {
          const header = item?.header ?? item
          if (header?.id === undefined) continue
          byId.set(String(header.id), {
            origin: header.origin ?? null,
            parentSession: header.parentSession ?? null,
          })
        }
      } catch {
        /* the live Agent headers still provide parent links */
      }
      this.sessionCache = { at: now, byId }
    } finally {
      this.sessionRefreshBusy = false
    }
  }

  async runningOwners() {
    await this.refreshSessionIndex()
    const workspaces = await listWorkspaces(this.ctx)
    const workspaceBySession = new Map()
    for (const workspace of workspaces) {
      for (const id of workspace.sessionIds) if (!workspaceBySession.has(id)) workspaceBySession.set(id, workspace)
    }
    let registry
    try {
      registry = service(this.ctx, 'workspaceRegistry')
    } catch {
      registry = undefined
    }
    const rows = []
    for (const agent of this.listAgents()) {
      if (agent?.status !== 'running') continue
      const header = agent?.session?.header
      if (header === null || header === undefined) continue
      const id = String(header.id ?? agent.id ?? '')
      if (id === '') continue
      const cwd = this.canonicalRoot(header.cwd)
      if (cwd === '') continue
      const roots = new Set([cwd])
      let workspace = workspaceBySession.get(id)
      if (workspace === undefined && typeof registry?.resolveBySession === 'function') {
        try {
          const found = registry.resolveBySession(id)
          if (found !== undefined && found !== null) {
            workspace = {
              id: String(found.id ?? ''),
              roots: environmentResourcePaths(registry.environments, found.defaultEnvironmentId).map((p) => normalizePath(p)),
              sessionIds: Array.isArray(found.sessionIds) ? found.sessionIds.map(String) : [],
              environmentId: typeof found.defaultEnvironmentId === 'string' ? found.defaultEnvironmentId : null,
            }
          }
        } catch {
          workspace = undefined
        }
      }
      if (workspace !== undefined) {
        for (const root of workspace.roots) {
          const canonical = this.canonicalRoot(root)
          if (canonical !== '') roots.add(canonical)
        }
      }
      rows.push({
        id,
        rootId: resolveRootSessionId(this.sessionCache.byId, id),
        cwd,
        roots: [...roots],
      })
    }
    return rows
  }

  collectRunning(rows) {
    const result = new Map()
    for (const [key, entry] of this.watchers) {
      const ids = []
      for (const row of Array.isArray(rows) ? rows : []) {
        if (!row.roots.some((root) => pathsOverlap(root, entry.root))) continue
        if (typeof row.rootId === 'string' && row.rootId !== '' && !ids.includes(row.rootId)) ids.push(row.rootId)
      }
      result.set(key, ids)
    }
    return result
  }

  async syncAttribution() {
    const rows = await this.runningOwners()
    for (const row of rows) {
      for (const root of row.roots) await this.ensureWatcher(root)
    }
    const running = this.collectRunning(rows)
    for (const [key, ids] of running) this.attribution.update(key, ids)
    return rows
  }

  ignored(root, abs) {
    const rel = relativeSlash(root, abs)
    if (rel === '' || rel.startsWith('..')) return true
    if (rel.split('/').some((part) => PRUNE_DIRS.has(part))) return true
    if (insideOrSame(this.dshHome, abs) || similarlyProtected(this.pluginRoot, abs)) return true
    return false
  }

  async recordBatch(root, paths) {
    if (this.closed) return
    const key = pathKey(root)
    if (!this.watchers.has(key)) return
    await this.syncAttribution()
    const owners = [...new Set(this.attribution.ownersFor(key))]
      .filter((id) => typeof id === 'string' && id !== '' && !this.store.isRetired(id))
    if (owners.length === 0) return
    const records = []
    const now = Date.now()
    for (const abs of paths) {
      if (this.ignored(root, abs)) continue
      let info
      try {
        info = await lstat(abs, { bigint: true })
      } catch (error) {
        if (error?.code !== 'ENOENT') continue
        info = null
      }
      if (info !== null && (info.isSymbolicLink() || !info.isFile())) continue
      const rel = relativeSlash(root, abs)
      if (rel === '' || rel.startsWith('..')) continue
      let operation = 'm'
      let size = 0
      let hash = ''
      if (info === null) {
        const last = await this.store.lastRecord(root, rel)
        if (last === undefined) continue
        operation = 'd'
      } else {
        size = Number(info.size)
        const birth = Number(info.birthtimeMs) || 0
        const createdByBirth = birth > this.startedAt - BIRTH_TOLERANCE_MS
        const last = await this.store.lastRecord(root, rel)
        if (last === undefined) operation = createdByBirth ? 'c' : 'm'
        else if (last.o === 'd') operation = createdByBirth ? 'c' : 'm'
        else operation = birth > (Number(last.t) || 0) + BIRTH_TOLERANCE_MS ? 'c' : 'm'
        if (Number(info.size) <= OWNERSHIP_HASH_LIMIT_BYTES) {
          try {
            hash = sha256Hex(await readFile(abs))
          } catch {
            hash = ''
          }
        }
      }
      for (const owner of owners) {
        if (this.store.isRetired(owner)) continue
        records.push({ t: now, p: rel, s: owner, o: operation, z: size, h: hash })
      }
    }
    if (records.length > 0) await this.store.append(root, records)
  }

  async poll() {
    if (this.closed) return
    try {
      await this.refreshRoots()
      await this.syncAttribution()
    } catch (error) {
      this.warnOnce('poll', `workspace watcher poll failed: ${error?.message ?? error}`)
    }
  }

  async start() {
    if (this.closed) return
    try {
      const off = this.ctx.on('session/created', (session) => {
        const cwd = session?.header?.cwd
        if (typeof cwd === 'string' && cwd !== '') {
          const root = this.canonicalRoot(cwd)
          if (root !== '') void this.ensureWatcher(root)
        }
      })
      if (typeof off === 'function') this.sessionHandlers.push(off)
    } catch {
      /* The periodic poll still picks up new roots. */
    }
    await this.refreshRoots()
    await this.poll()
    if (this.closed) return
    this.pollTimer = setInterval(() => { void this.poll() }, POLL_MS)
    this.pollTimer.unref?.()
  }

  async stop() {
    if (this.closed) return
    this.closed = true
    if (this.pollTimer !== null) clearInterval(this.pollTimer)
    this.pollTimer = null
    for (const off of this.sessionHandlers.splice(0)) {
      try { off() } catch { /* ignore */ }
    }
    for (const entry of this.watchers.values()) {
      if (entry.timer !== null) clearTimeout(entry.timer)
      try { entry.watcher.close() } catch { /* already closed */ }
    }
    this.watchers.clear()
  }
}

function similarlyProtected(root, abs) {
  return samePath(root, abs) || insideOrSame(root, abs)
}
