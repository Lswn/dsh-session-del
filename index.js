/**
 * Delete a conversation together with the workspace files it created.
 *
 * Host half. Since DSH 0.4, `WorkspaceRegistry.deleteSession()` owns the
 * permanent-deletion flow: it computes the session's subagent/side descendants,
 * stops running work, takes the persistence write locks, removes the stored
 * history, clears registry references, and announces `workspace/session-deleted`.
 * This plugin delegates that flow, answers its `workspace/session-stop` request
 * by disposing the Agent handles it retained (0.4.0-rc.1's ordinary-session
 * stop listener only cancels a running turn), and cleans the two side-car
 * stores the registry does not own: projection-cache entries and workspace-mover
 * migration backups.
 *
 * The file attribution is read-only and stateless. Unlike the snapshot plugin
 * this one was extracted from, it stores no file content, snapshots, backups or
 * background ledger. See lib/attribution.js for the ownership evidence.
 */
import { randomUUID } from 'node:crypto'
import { lstatSync, readdirSync, rmSync, statSync } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { discoverCreatedFiles } from './lib/attribution.js'
import { OwnershipStore } from './lib/ownership-store.js'
import { FileOwnershipWatcher } from './lib/ownership-watcher.js'
import { pathKey } from './lib/paths.js'
import { removePreviewedFiles } from './lib/remove.js'

export const name = 'session-del'
export const inject = ['workspaceRegistry', 'sessionPersistence', 'agents']

/** Absolute logical channel prefix used by both halves. */
export const CHANNEL = '/session-del'

const PLUGIN_ROOT = dirname(fileURLToPath(import.meta.url))
const PREVIEW_TTL_MS = 10 * 60 * 1000
const MAX_PREVIEWS = 50
const PREVIEW_LIST_LIMIT = 100

/** Session ids are plain path segments by construction; refuse anything else. */
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/
const original = Symbol.for('cordis.original')
const extend = Symbol.for('cordis.extend')
const cordisEffect = Symbol.for('cordis.effect')
const raw = (value) => value?.[original] ?? value

/** A stable business failure understood by the Client half. */
export class SessionDeleteError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'SessionDeleteError'
    this.code = code
    this.details = details
  }
}

function dshHome() {
  const fromEnv = process.env.DSH_HOME
  return typeof fromEnv === 'string' && fromEnv.trim() !== '' ? resolve(fromEnv) : join(homedir(), '.dsh')
}

function validId(value) {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) {
    throw new SessionDeleteError('invalid', 'The session identifier is missing or is not a valid session id.')
  }
  return value
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

function optionalService(ctx, name) {
  try {
    return ctx.get?.(name)
  } catch {
    return undefined
  }
}

function isDirectory(path) {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/**
 * Sum the regular files below a directory without following links (used only
 * for the size estimate shown in the confirmation dialog).
 * @param {string} root - absolute directory.
 * @returns {{bytes: number, files: number}}
 */
export function measureDirectory(root) {
  let bytes = 0
  let files = 0
  const stack = [{ path: root, depth: 0 }]
  while (stack.length > 0 && files < 20000) {
    const { path, depth } = stack.pop()
    let entries
    try {
      entries = readdirSync(path, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const full = join(path, entry.name)
      try {
        if (entry.isSymbolicLink()) {
          bytes += lstatSync(full).size
        } else if (entry.isDirectory()) {
          if (depth < 8) stack.push({ path: full, depth: depth + 1 })
        } else if (entry.isFile()) {
          bytes += statSync(full).size
          files += 1
        }
      } catch {
        // The dialog size is an estimate; ignore entries that vanish.
      }
    }
  }
  return { bytes, files }
}

function projectionTable(ctx) {
  try {
    return ctx.get?.('sessionProjectionCache')?.table ?? null
  } catch {
    return null
  }
}

function projectionRecord(ctx, id) {
  try {
    return projectionTable(ctx)?.get?.(id) ?? undefined
  } catch {
    return undefined
  }
}

function snapshotBytes(snapshot, id) {
  if (typeof snapshot?.sizeBytes === 'number' && Number.isFinite(snapshot.sizeBytes)) return snapshot.sizeBytes
  const artifact = snapshot?.location?.path
  if (typeof artifact === 'string' && artifact !== '') {
    try {
      const candidate = dirname(resolve(artifact))
      if (basename(candidate) === id && isDirectory(candidate)) return measureDirectory(candidate).bytes
    } catch {
      // Fall through to zero; the size is only an estimate for the dialog.
    }
  }
  return 0
}

function isBackupFilenameFor(id, entryName) {
  if (typeof entryName !== 'string' || !entryName.startsWith(`${id}.`)) return false
  const suffix = entryName.slice(id.length + 1)
  return /^[0-9]+\.[0-9a-fA-F]+(?:\.[A-Za-z0-9]+)?$/.test(suffix)
}

/**
 * Count workspace-mover migration backups named for this session, when that
 * plugin has a backups directory. Only exact `<sessionId>.<timestamp>.<hash>`
 * files are considered; another session's backup can never match.
 */
function workspaceMoverBackups(id) {
  const dir = join(dshHome(), 'workspace-mover', 'backups')
  let names = []
  try {
    names = readdirSync(dir)
  } catch {
    return { count: 0, bytes: 0 }
  }
  let count = 0
  let bytes = 0
  for (const entryName of names) {
    if (!isBackupFilenameFor(id, entryName)) continue
    try {
      const info = lstatSync(join(dir, entryName))
      if (info.isFile()) {
        count += 1
        bytes += info.size
      }
    } catch {
      // A concurrently removed backup simply does not count.
    }
  }
  return { count, bytes }
}

function removeWorkspaceMoverBackups(id, warnings) {
  const dir = join(dshHome(), 'workspace-mover', 'backups')
  let names = []
  try {
    names = readdirSync(dir)
  } catch {
    return { removed: 0, bytes: 0 }
  }
  let removed = 0
  let bytes = 0
  for (const entryName of names) {
    if (!isBackupFilenameFor(id, entryName)) continue
    const full = join(dir, entryName)
    try {
      const info = lstatSync(full)
      if (!info.isFile()) continue
      rmSync(full)
      removed += 1
      bytes += info.size
    } catch (error) {
      warnings.push(`workspace-mover backup ${entryName}: ${errorMessage(error)}`)
    }
  }
  return { removed, bytes }
}

/**
 * The same deletion set `WorkspaceRegistry.deleteSession()` uses: the root and
 * every descendant reachable through `parentSession` whose origin is
 * `subagent` or `side`. Ordinary forks and rewind children stay out.
 * @param {string} rootId
 * @param {Iterable<object>} headers
 * @returns {string[]} root first
 */
export function collectDeletionSet(rootId, headers) {
  const children = new Map()
  for (const header of headers) {
    if (header?.parentSession === undefined) continue
    if (header.origin !== 'subagent' && header.origin !== 'side') continue
    const parent = String(header.parentSession)
    const siblings = children.get(parent) ?? []
    const childId = String(header.id)
    if (!siblings.includes(childId)) siblings.push(childId)
    children.set(parent, siblings)
  }
  const collected = [rootId]
  const seen = new Set(collected)
  for (let index = 0; index < collected.length; index += 1) {
    for (const child of children.get(collected[index]) ?? []) {
      if (seen.has(child)) continue
      seen.add(child)
      collected.push(child)
    }
  }
  return collected
}

/**
 * Collect the titles-independent deletion facts for preview: the deletion set
 * and every known stored snapshot.
 */
async function collectDeletionInfo(ctx, id, rootSnapshot) {
  const headerById = new Map()
  const snapshotById = new Map()
  let snapshots = []
  try {
    const listed = await ctx.sessionPersistence.list()
    if (Array.isArray(listed)) snapshots = listed
  } catch {
    snapshots = []
  }
  for (const snapshot of snapshots) {
    const header = snapshot?.header
    if (header === undefined || header.id === undefined) continue
    headerById.set(String(header.id), header)
    snapshotById.set(String(header.id), snapshot)
  }
  if (rootSnapshot?.header?.id !== undefined) {
    const rootKey = String(rootSnapshot.header.id)
    headerById.set(rootKey, rootSnapshot.header)
    snapshotById.set(rootKey, rootSnapshot)
  }
  const sessions = optionalService(ctx, 'sessions')
  if (sessions !== undefined) {
    try {
      for (const session of sessions.list()) {
        if (session?.header?.id !== undefined) headerById.set(String(session.header.id), session.header)
      }
    } catch {
      // The stored headers still provide the deletion set.
    }
  }
  const ids = collectDeletionSet(id, headerById.values())
  return { ids, headerById, snapshotById, snapshots }
}

/**
 * Clean up leftovers that failed or interrupted deletions leave in Workspace
 * records.
 *
 * A Workspace record can still account session ids whose headers are no longer
 * indexed, for example after an earlier deletion removed the history but could
 * not finish updating the registry. The archive and pin sets can name the same
 * missing ids. Remove those ids before deleteSession, so they do not stay
 * dangling, and let the caller clean their derived stores once their absence
 * is confirmed.
 *
 * A stored record can also carry a legacy `path` member. DSH 0.4.0-rc.2 strips
 * that unknown key while parsing the stored record, so it is normally absent
 * from the table here; if a runtime does expose it, remove it because
 * currentWorkspaceRecord() would reject the record as a version 2 record.
 *
 * The table is the registry's own storage-domain table; the update runs on
 * the registry's operation queue so no other registry write interleaves.
 */
async function repairWorkspaceRecords(ctx) {
  const registry = ctx.workspaceRegistry
  const table = registry?.table
  const headers = registry?.headers
  if (table === undefined || typeof table.entries !== 'function' || typeof table.update !== 'function'
    || headers === undefined || headers === null || typeof headers.has !== 'function') {
    return { repairedRecords: 0, prunedSessionIds: [] }
  }
  let repairedRecords = 0
  const pruned = new Set()
  const repair = async () => {
    for (const [workspaceId, stored] of [...table.entries()]) {
      if (stored === null || typeof stored !== 'object') continue
      const ids = Array.isArray(stored.sessionIds) ? stored.sessionIds : []
      const kept = ids.filter(sessionId => headers.has(sessionId))
      if (!('path' in stored) && kept.length === ids.length) continue
      await table.update(workspaceId, (current) => {
        if (current === null || typeof current !== 'object') return current
        const next = { ...current }
        delete next.path
        if (Array.isArray(next.sessionIds)) {
          next.sessionIds = next.sessionIds.filter(sessionId => headers.has(sessionId))
        }
        return next
      })
      for (const sessionId of ids) if (!headers.has(sessionId)) pruned.add(String(sessionId))
      repairedRecords += 1
    }
    if (typeof registry.requireState === 'function' && typeof registry.setState === 'function') {
      const state = registry.requireState()
      if (state !== null && state !== undefined) {
        const archived = Array.isArray(state.archivedSessionIds) ? state.archivedSessionIds : []
        const pinned = Array.isArray(state.pinnedSessionIds) ? state.pinnedSessionIds : []
        const nextArchived = archived.filter(sessionId => headers.has(sessionId))
        const nextPinned = pinned.filter(sessionId => headers.has(sessionId))
        if (nextArchived.length !== archived.length || nextPinned.length !== pinned.length) {
          for (const sessionId of [...archived, ...pinned]) {
            if (!headers.has(sessionId)) pruned.add(String(sessionId))
          }
          await registry.setState({ ...state, archivedSessionIds: nextArchived, pinnedSessionIds: nextPinned })
        }
      }
    }
  }
  if (typeof registry.enqueueOperation === 'function') await registry.enqueueOperation(repair)
  else await repair()
  return { repairedRecords, prunedSessionIds: [...pruned] }
}

/** Ids that are neither live nor present in session persistence, using a fresh stat. */
async function confirmedGoneIds(ctx, ids) {
  const gone = []
  for (const rawId of ids) {
    const id = String(rawId)
    try {
      if (optionalService(ctx, 'sessions')?.get?.(id) !== undefined) continue
    } catch {
      continue
    }
    try {
      if ((await ctx.sessionPersistence.stat(id)) !== undefined) continue
    } catch {
      continue
    }
    gone.push(id)
  }
  return gone
}

/**
 * Map the WorkspaceRegistry's documented deletion failures onto the stable
 * codes the Client half localizes. Returns null for an unknown failure.
 */
function mapRegistryError(error) {
  const name = error && typeof error === 'object' ? error.name : ''
  if (name === 'WorkspaceUnknownSessionError') {
    return new SessionDeleteError('missing', 'No session files were found for this session.')
  }
  if (name === 'WorkspaceSessionDeleteOriginError') {
    return new SessionDeleteError('subagent', 'This subagent session can only be deleted together with the session that created it.')
  }
  if (name === 'WorkspaceSessionDeleteUnsupportedError') {
    return new SessionDeleteError('unsupported', 'The session persistence backend does not support deletion.')
  }
  if (name === 'WorkspaceSessionReleaseTimeoutError') {
    return new SessionDeleteError('timeout', 'The session did not stop in time; wait a moment and try again.')
  }
  if (name === 'SessionAlreadyOwnedError') {
    return new SessionDeleteError('busy', 'Another process owns this session\'s write handle.')
  }
  if (name === 'WorkspaceSessionDeleteFailedError') {
    const remaining = Array.isArray(error.remainingSessionIds) ? error.remainingSessionIds.map(String) : []
    return new SessionDeleteError('failed', 'The session deletion did not finish.', { remainingSessionIds: remaining })
  }
  return null
}

/**
 * Clean up what the official deletion does not own and tell a Client that is
 * not listening to a disposal edge (a cold session) that its row is gone.
 *
 * @param {object} ctx
 * @param {object} runtime
 * @param {readonly string[]} ids - sessions confirmed gone by the registry.
 * @param {number} mark - disposal tick captured before the deletion started.
 */
async function cleanupDeletedSessions(ctx, runtime, ids, mark) {
  const warnings = []
  let removedProjectionCount = 0
  let projectionBytes = 0
  let removedBackups = 0
  let backupBytes = 0
  let emittedRemovalEvents = 0

  const table = projectionTable(ctx)
  if (table === null || typeof table.delete !== 'function') {
    warnings.push('the projection cache is unavailable; cached session details could not be cleaned')
  }

  for (const rawId of ids) {
    const id = String(rawId)

    if (table !== null && typeof table.delete === 'function') {
      try {
        const record = table.get?.(id)
        if (record !== undefined) {
          try {
            projectionBytes += Buffer.byteLength(JSON.stringify(record), 'utf8')
          } catch {
            // The byte estimate is not important to deletion success.
          }
        }
        if (await table.delete(id)) removedProjectionCount += 1
      } catch (error) {
        warnings.push(`projection cache entry for ${id}: ${errorMessage(error)}`)
      }
    }

    const backups = removeWorkspaceMoverBackups(id, warnings)
    removedBackups += backups.removed
    backupBytes += backups.bytes

    // A disposed live session already produced api-session/removed through the
    // session controller. A cold session has no disposal edge, so produce the
    // same event ourselves to remove its sidebar row without a reload.
    if (!runtime.wasDisposedSince(id, mark)) {
      try {
        ctx.emit('api-session/removed', id)
        emittedRemovalEvents += 1
      } catch (error) {
        warnings.push(`session list update for ${id}: ${errorMessage(error)}`)
      }
    }
  }

  return { warnings, removedProjectionCount, projectionBytes, removedBackups, backupBytes, emittedRemovalEvents }
}

function basePreview(id, title) {
  return {
    sessionId: id,
    title,
    canDelete: false,
    reason: null,
    live: false,
    running: false,
    sessionBytes: 0,
    projectionBytes: 0,
    backupCount: 0,
    backupBytes: 0,
    descendantCount: 0,
    previewToken: null,
    files: [],
    fileCount: 0,
    fileBytes: 0,
    fileListLimit: PREVIEW_LIST_LIMIT,
    unreadableFileMembers: 0,
    shellInferenceComplete: false,
    shellDeclined: null,
    ambiguousFileCount: 0,
    updatedIgnored: 0,
  }
}

async function doPreview(ctx, runtime, payload) {
  const id = validId(payload?.sessionId)
  const title = typeof payload?.displayTitle === 'string' ? payload.displayTitle.slice(0, 500) : ''
  const result = basePreview(id, title)

  let snapshot
  try {
    snapshot = await ctx.sessionPersistence.stat(id)
  } catch (error) {
    throw new SessionDeleteError('internal-error', `Could not read the session metadata: ${errorMessage(error)}`)
  }
  let liveSession
  try {
    liveSession = optionalService(ctx, 'sessions')?.get?.(id)
  } catch {
    liveSession = undefined
  }
  result.live = liveSession !== undefined
  if (snapshot === undefined && liveSession === undefined) {
    result.reason = 'missing'
    return result
  }

  let supported = false
  try {
    supported = ctx.sessionPersistence.capabilities?.()?.delete === true
  } catch {
    supported = false
  }
  if (!supported) {
    result.reason = 'unsupported'
    return result
  }

  const info = await collectDeletionInfo(ctx, id, snapshot)
  const header = info.headerById.get(id) ?? liveSession?.header ?? snapshot?.header
  if (header?.origin === 'subagent' && header.parentSession !== undefined
    && info.headerById.has(String(header.parentSession))) {
    result.reason = 'subagent'
    return result
  }

  let sessionBytes = 0
  let projectionBytes = 0
  let backupCount = 0
  let backupBytes = 0
  let running = false
  const agents = optionalService(ctx, 'agents')
  for (const memberId of info.ids) {
    sessionBytes += snapshotBytes(info.snapshotById.get(memberId), memberId)
    const record = projectionRecord(ctx, memberId)
    if (record !== undefined) {
      try {
        projectionBytes += Buffer.byteLength(JSON.stringify(record), 'utf8')
      } catch {
        // ignore an unserializable foreign record
      }
    }
    const backups = workspaceMoverBackups(memberId)
    backupCount += backups.count
    backupBytes += backups.bytes
    try {
      if (agents?.get?.(memberId)?.status === 'running') running = true
    } catch {
      // The running note is advisory only.
    }
  }

  result.canDelete = true
  result.reason = null
  result.running = running
  result.sessionBytes = sessionBytes
  result.projectionBytes = projectionBytes
  result.backupCount = backupCount
  result.backupBytes = backupBytes
  result.descendantCount = Math.max(0, info.ids.length - 1)

  const discovery = await discoverCreatedFiles({
    persistence: ctx.sessionPersistence,
    memberIds: info.ids,
    headerById: info.headerById,
    snapshots: info.snapshots ?? [],
    extraExcludes: [PLUGIN_ROOT],
    dshHome: dshHome(),
  })
  let ownershipCandidates = { files: [], skipped: [] }
  try {
    ownershipCandidates = await runtime.ownership.discoverCandidates({
      memberIds: info.ids,
      extraExcludes: [PLUGIN_ROOT],
      dshHome: dshHome(),
    })
  } catch (error) {
    ctx.logger?.warn?.(`session-del: reading the ownership log failed: ${errorMessage(error)}`)
  }
  const byPath = new Map()
  for (const file of discovery.files) byPath.set(pathKey(file.path), file)
  for (const file of ownershipCandidates.files) {
    const key = pathKey(file.path)
    const existing = byPath.get(key)
    // Direct watcher evidence is stronger than a shell time-window inference.
    if (existing === undefined || existing.tool === 'shell') byPath.set(key, file)
  }
  const files = []
  const candidates = [...byPath.values()].sort(
    (left, right) => (left.display < right.display ? -1 : left.display > right.display ? 1 : 0),
  )
  for (const file of candidates) {
    try {
      const info2 = await lstat(file.path, { bigint: true })
      if (!info2.isFile() || info2.isSymbolicLink()) continue
      files.push({
        ...file,
        identity: {
          size: info2.size.toString(),
          mtimeNs: info2.mtimeNs.toString(),
          birthtimeNs: info2.birthtimeNs.toString(),
          dev: info2.dev.toString(),
          ino: info2.ino.toString(),
        },
      })
    } catch {
      // The file disappeared between discovery and preview capture.
    }
  }
  const fileBytes = files.reduce((sum, file) => sum + Number(file.bytes || 0), 0)
  const now = Date.now()
  for (const [key, plan] of runtime.previews) {
    if (plan.expiresAt <= now) runtime.previews.delete(key)
  }
  while (runtime.previews.size >= MAX_PREVIEWS) {
    const oldest = runtime.previews.keys().next().value
    if (oldest === undefined) break
    runtime.previews.delete(oldest)
  }
  const previewToken = randomUUID()
  runtime.previews.set(previewToken, {
    sessionId: id,
    files,
    expiresAt: now + PREVIEW_TTL_MS,
  })

  result.previewToken = previewToken
  result.files = files.slice(0, PREVIEW_LIST_LIMIT).map((file) => ({
    display: file.display,
    bytes: file.bytes,
    tool: file.tool,
  }))
  result.fileCount = files.length
  result.fileBytes = fileBytes
  result.fileListLimit = PREVIEW_LIST_LIMIT
  result.unreadableFileMembers = discovery.unreadableMembers.length
  result.shellInferenceComplete = discovery.shell.enabled === true && discovery.shell.complete === true
  result.shellDeclined = discovery.shell.declined
  result.shellFileCount = files.filter((file) => file.tool === 'shell').length
  result.ambiguousFileCount = discovery.shell.ambiguous
  result.updatedIgnored = discovery.updatedIgnored
  return result
}

async function doDelete(ctx, runtime, payload) {
  const id = validId(payload?.sessionId)
  const previewToken = typeof payload?.previewToken === 'string' ? payload.previewToken : ''
  const plan = previewToken === '' ? undefined : runtime.previews.get(previewToken)
  if (plan === undefined || plan.sessionId !== id || plan.expiresAt <= Date.now()) {
    throw new SessionDeleteError('preview-expired', 'The preview expired or does not match this session. Reopen the confirmation dialog.')
  }
  if (runtime.locks.has(id)) {
    throw new SessionDeleteError('busy', 'A deletion for this session is already in progress.')
  }
  runtime.locks.add(id)
  runtime.previews.delete(previewToken)
  try {
    // DSH 0.4.0-rc.2 throws from currentWorkspaceRecord() if a v3 workspace
    // record still carries the legacy `path` field, after the session history
    // is already gone. Strip it (and prune unindexed member ids left by an
    // earlier such failure) before asking the registry to delete.
    let repaired = { repairedRecords: 0, prunedSessionIds: [] }
    try {
      repaired = await repairWorkspaceRecords(ctx)
    } catch (error) {
      ctx.logger?.warn?.(`session-del: workspace metadata repair failed: ${errorMessage(error)}`)
    }

    let snapshot
    try {
      snapshot = await ctx.sessionPersistence.stat(id)
    } catch {
      snapshot = undefined
    }
    let plannedIds = [id]
    try {
      plannedIds = (await collectDeletionInfo(ctx, id, snapshot)).ids
    } catch {
      plannedIds = [id]
    }
    const mark = runtime.disposeMark()

    let deletedIds
    try {
      const deleted = await ctx.workspaceRegistry.deleteSession(id)
      deletedIds = Array.isArray(deleted) ? deleted.map(String) : [id]
    } catch (error) {
      const mapped = mapRegistryError(error)
      if (mapped !== null && mapped.code === 'failed' && Array.isArray(error.remainingSessionIds)) {
        // The registry may have removed some members before a later member
        // failed. Clean up those confirmed-gone members too.
        const remaining = new Set(error.remainingSessionIds.map(String))
        const gone = plannedIds.filter((memberId) => !remaining.has(memberId))
        if (gone.length > 0) {
          const cleanup = await cleanupDeletedSessions(ctx, runtime, gone, mark)
          mapped.details = { ...mapped.details, cleanupWarnings: cleanup.warnings }
        }
      }
      throw mapped ?? error
    }

    const staleGone = await confirmedGoneIds(ctx, repaired.prunedSessionIds)
    const cleanupIds = [...new Set([...deletedIds, ...staleGone])]
    const cleanup = await cleanupDeletedSessions(ctx, runtime, cleanupIds, mark)
    let fileCleanup
    try {
      fileCleanup = await removePreviewedFiles(plan.files, {
        dshHome: dshHome(),
        extraExcludes: [PLUGIN_ROOT],
      })
    } catch (error) {
      fileCleanup = {
        removedCount: 0,
        removedBytes: 0,
        removedDirectories: [],
        removedDirectoryCount: 0,
        skippedCount: 0,
        failedCount: plan.files.length,
        failed: [{ display: '(file cleanup)', reason: errorMessage(error) }],
        skipped: [],
        directoryFailures: [],
        directoryFailureCount: 0,
      }
    }
    const cleanupWarnings = [...cleanup.warnings]
    for (const failure of fileCleanup.directoryFailures ?? []) {
      cleanupWarnings.push(`empty directory ${failure.display}: ${failure.reason}`)
    }
    try {
      await runtime.ownership.removeSessions(cleanupIds)
    } catch (error) {
      cleanupWarnings.push(`ownership log cleanup: ${errorMessage(error)}`)
    }
    const warnings = [...cleanupWarnings]
    for (const failure of fileCleanup.failed) {
      warnings.push(`workspace file ${failure.display}: ${failure.reason}`)
    }
    const title = typeof payload?.displayTitle === 'string' ? payload.displayTitle.slice(0, 500) : ''
    return {
      sessionId: id,
      title,
      deletedSessionIds: deletedIds,
      cleanedStaleSessionIds: staleGone,
      repairedWorkspaceRecords: repaired.repairedRecords,
      removedProjectionCount: cleanup.removedProjectionCount,
      removedBackups: cleanup.removedBackups,
      backupBytes: cleanup.backupBytes,
      emittedRemovalEvents: cleanup.emittedRemovalEvents,
      removedFiles: fileCleanup.removedCount,
      removedFileBytes: fileCleanup.removedBytes,
      removedDirectories: fileCleanup.removedDirectoryCount ?? 0,
      skippedFiles: fileCleanup.skippedCount,
      failedFiles: fileCleanup.failedCount,
      cleanupWarnings,
      fileFailures: fileCleanup.failed,
      fileSkipped: fileCleanup.skipped,
      warnings,
    }
  } finally {
    runtime.locks.delete(id)
  }
}

/**
 * Release a live Agent whose AgentHandle was created before this plugin
 * instance loaded — for example right after installing or updating the plugin
 * without restarting DSH. Such an Agent is not in runtime.handles, and DSH has
 * no public "dispose by session id" method: the handle lives with the caller
 * of agents.create/resume.
 *
 * The agent-loop factory registers one Cordis lifecycle effect per Agent on
 * that owner context, labelled `agentLoop.lifecycle(<sessionId>)`; disposing
 * that effect runs the same teardown as handle.dispose() (cancel, drain,
 * unwind the agent scope, close the Session writer, detach). The lookup is
 * fully feature-detected against the installed Cordis: when the layout is not
 * recognised it returns false and the previous behavior (delete reports busy)
 * is kept, so a future DSH release can never be broken by this fallback.
 *
 * @param {object} ctx - Host plugin context.
 * @param {string} sessionId - Session whose live Agent should be released.
 * @returns {Promise<boolean>} true when the Agent is no longer live.
 */
export async function releaseUntrackedAgent(ctx, sessionId) {
  const id = String(sessionId)
  let live = raw(ctx.agents?.get?.(id))
  if (live === undefined) return true
  const label = `agentLoop.lifecycle(${id})`
  const disposers = []
  try {
    const registry = raw(ctx.registry ?? ctx.root?.registry)
    registry?.forEach?.((runtime) => {
      let fibers
      try {
        fibers = runtime?.fibers
        if (fibers === undefined || fibers === null || typeof fibers[Symbol.iterator] !== 'function') return
      } catch {
        return
      }
      for (const fiber of fibers) {
        let list
        try {
          list = fiber?._disposables
          if (list === undefined || list === null || typeof list[Symbol.iterator] !== 'function') continue
        } catch {
          continue
        }
        for (const dispose of list) {
          let meta
          try {
            meta = dispose?.[cordisEffect]
          } catch {
            meta = undefined
          }
          if (typeof dispose === 'function' && meta?.label === label) disposers.push(dispose)
        }
      }
    })
  } catch (error) {
    ctx.logger?.warn?.(`session-del: scanning Agent lifecycles failed: ${errorMessage(error)}`)
  }
  if (disposers.length === 0) return false
  for (const dispose of disposers) {
    try {
      await dispose()
    } catch (error) {
      ctx.logger?.warn?.(`session-del: releasing live Agent for "${id}" failed: ${errorMessage(error)}`)
    }
  }
  live = raw(ctx.agents?.get?.(id))
  return live === undefined
}

/**
 * Build the Host runtime. `dispatch` is exposed for the in-process test
 * harness; production wiring is in `apply`.
 */
export function createRuntime(ctx) {
  const agentHandleRestorers = []
  // Keep the retained handles across a plugin HMR reload: the new instance
  // must still be able to release Agents that were created while the previous
  // instance was installed. Entries whose Agent is no longer live are dropped.
  const handleStoreKey = Symbol.for('dsh.session-del.agent-handles')
  let agentHandles = globalThis[handleStoreKey]
  if (!(agentHandles instanceof Map)) {
    agentHandles = new Map()
    globalThis[handleStoreKey] = agentHandles
  }
  try {
    for (const [sessionId, entry] of agentHandles) {
      if (raw(ctx.agents?.get?.(sessionId)) !== entry.agent) agentHandles.delete(sessionId)
    }
  } catch {
    agentHandles.clear()
  }
  const runtime = {
    locks: new Set(),
    /** Host-held preview plans: token -> {sessionId, files, expiresAt}. */
    previews: new Map(),
    /** Persistent metadata-only ownership records for sessions running while this plugin is active. */
    ownership: new OwnershipStore({ dshHome: dshHome() }),
    watching: null,
    /** Latest caller-owned AgentHandle seen per session id. */
    handles: agentHandles,
    mounted: false,
    rpcDispose: undefined,
    /** Sequence of observed session/disposed events, used to detect disposal an owned call triggered. */
    disposeSeq: 0,
    disposedAt: new Map(),
    disposeMark() {
      return runtime.disposeSeq
    },
    wasDisposedSince(id, mark) {
      return (runtime.disposedAt.get(String(id)) ?? 0) > mark
    },
    startWatching() {
      if (runtime.watching !== null) return
      try {
        const watcher = new FileOwnershipWatcher({
          ctx,
          store: runtime.ownership,
          pluginRoot: PLUGIN_ROOT,
          dshHome: dshHome(),
          logger: ctx.logger,
        })
        runtime.watching = watcher
        void watcher.start().catch((error) => {
          ctx.logger?.warn?.(`session-del: owner watcher failed to start: ${errorMessage(error)}`)
        })
      } catch (error) {
        ctx.logger?.warn?.(`session-del: owner watcher setup failed: ${errorMessage(error)}`)
      }
    },
    mount(owner) {
      if (runtime.mounted) return
      runtime.mounted = true
      let connection
      try {
        connection = owner?.connection ?? owner?.get?.('connection')
      } catch {
        connection = undefined
      }
      if (connection?.rpc?.handle === undefined) return
      const rawConnection = connection[original] ?? connection
      let scoped = connection
      try {
        scoped = rawConnection?.[extend]?.({ ctx: owner }) ?? connection
      } catch {
        scoped = connection
      }
      let dispose
      try {
        dispose = scoped.rpc.handle(CHANNEL, dispatch)
      } catch (error) {
        ctx.logger?.warn?.(`session-del: RPC channel registration failed: ${errorMessage(error)}`)
        return
      }
      runtime.rpcDispose = dispose
      try {
        owner.effect?.(() => () => {
          try {
            void dispose?.()
          } catch {
            // already disposed with its fiber
          }
        }, 'session-del: RPC channel')
      } catch {
        // owner.effect is unavailable only in a bare test context
      }
    },
    dispose() {
      try {
        void runtime.rpcDispose?.()
      } catch {
        // ignore
      }
      runtime.rpcDispose = undefined
      runtime.locks.clear()
      runtime.previews.clear()
      const watcher = runtime.watching
      runtime.watching = null
      if (watcher !== null) {
        try { void watcher.stop().catch(() => undefined) } catch { /* ignore */ }
      }
      for (const undo of agentHandleRestorers.splice(0).reverse()) {
        try {
          undo()
        } catch {
          // The registry may already have been replaced during a reload.
        }
      }
    },
  }

  // DSH 0.4.0-rc.1's ordinary-session session-stop listener only cancels a
  // running turn (dsh-agent/src/archive-admission.ts). The AgentHandle whose
  // dispose() would release the persistence writer lives with the caller of
  // agents.create/resume, so retain those handles here and release them for
  // every workspace/session-stop (permanent deletion and stop-and-archive).
  try {
    const agents = raw(ctx.agents)
    if (agents !== undefined && agents !== null) {
      for (const method of ['create', 'resume', 'createFromData']) {
        const originalMethod = agents[method]
        if (typeof originalMethod !== 'function') continue
        const wrapped = async function (...args) {
          const handle = await Reflect.apply(originalMethod, this, args)
          try {
            const agent = raw(handle?.agent)
            if (agent !== undefined && agent !== null && typeof handle?.dispose === 'function') {
              runtime.handles.set(String(agent.id), { handle, agent })
            }
          } catch {
            // Tracking is best effort; the registry will report busy if a
            // writer remains instead of us risking an unsafe deletion.
          }
          return handle
        }
        try {
          agents[method] = wrapped
          agentHandleRestorers.push(() => {
            if (agents[method] === wrapped) agents[method] = originalMethod
          })
        } catch {
          // A frozen registry only disables the live-holder release path.
        }
      }
    }
  } catch {
    // No Agent service in a bare test context; cold-session deletion still works.
  }

  try {
    ctx.on('agent/disposed', (payload) => {
      const agent = raw(payload?.agent)
      if (agent === undefined || agent === null) return
      const id = String(agent.id)
      const entry = runtime.handles.get(id)
      if (entry !== undefined && entry.agent === agent) runtime.handles.delete(id)
    })
  } catch {
    // Without the event, stale entries are ignored by the identity check below.
  }

  try {
    ctx.on('workspace/session-stop', async (request) => {
      const sessionIds = Array.isArray(request?.sessionIds) ? request.sessionIds : []
      const jobs = []
      // sessionIds is root-first; start descendants first where possible.
      for (const rawId of [...sessionIds].reverse()) {
        const id = String(rawId)
        const entry = runtime.handles.get(id)
        const live = raw(ctx.agents?.get?.(id))
        if (entry !== undefined) {
          runtime.handles.delete(id)
          if (live === undefined || live === entry.agent) {
            jobs.push((async () => {
              try {
                await entry.handle.dispose()
              } catch (error) {
                ctx.logger?.warn?.(`session-del: releasing Agent for "${id}" failed: ${errorMessage(error)}`)
              }
            })())
            continue
          }
          // The tracked Agent is gone and another instance is live under this
          // id: release the live one through its lifecycle effect below.
        }
        if (live === undefined) continue
        jobs.push((async () => {
          const released = await releaseUntrackedAgent(ctx, id)
          if (!released) {
            ctx.logger?.warn?.(`session-del: live session "${id}" was loaded before this plugin; its write handle could not be released. Restart DSH and try again.`)
          }
        })())
      }
      await Promise.allSettled(jobs)
    })
  } catch {
    // A context without the workspace event only loses the live-holder release.
  }

  // Track session/disposed for the plugin lifetime. This is how we tell a live
  // member (whose disposal already emits api-session/removed) from a cold one.
  try {
    ctx.on('session/disposed', (session) => {
      const sessionId = session?.id ?? session?.session?.id
      if (sessionId === undefined) return
      runtime.disposeSeq += 1
      runtime.disposedAt.set(String(sessionId), runtime.disposeSeq)
    })
  } catch {
    // Without the event, every deleted member just gets the removal event.
  }

  const dispatch = async (endpoint, payload = {}, signal) => {
    if (signal?.aborted) {
      return { ok: false, error: { code: 'cancelled', message: 'The request was cancelled.', details: {} } }
    }
    try {
      if (endpoint === 'preview') return { ok: true, value: await doPreview(ctx, runtime, payload) }
      if (endpoint === 'delete') return { ok: true, value: await doDelete(ctx, runtime, payload) }
      return {
        ok: false,
        error: { code: 'bad-request', message: `Unknown session-delete endpoint '${String(endpoint)}'.`, details: {} },
      }
    } catch (error) {
      const mapped = error instanceof SessionDeleteError ? error : mapRegistryError(error)
      if (mapped !== null) {
        return { ok: false, error: { code: mapped.code, message: mapped.message, details: mapped.details ?? {} } }
      }
      ctx.logger?.warn?.(`session-del: request failed: ${errorMessage(error)}`)
      return {
        ok: false,
        error: { code: 'internal-error', message: errorMessage(error), details: {} },
      }
    }
  }
  runtime.dispatch = dispatch
  return runtime
}

/**
 * Cordis Host plugin entry.
 * @param ctx - plugin context with the required workspace/persistence services.
 */
export function apply(ctx) {
  const runtime = createRuntime(ctx)
  ctx.effect(() => () => runtime.dispose(), 'session-del: runtime')
  runtime.startWatching()
  // The RPC channel needs the Connection service's own web context. Keep the
  // rest of the plugin service-only for hosts without a web server.
  if (typeof ctx.inject === 'function') {
    ctx.inject(['connection', 'webServer'], (webCtx) => runtime.mount(webCtx))
  } else {
    runtime.mount(ctx)
  }
}
