/**
 * Discover the workspace files one conversation tree created.
 *
 * This module is deliberately read-only and stateless. It derives its answer
 * from the durable session events and from NTFS creation times; it does not
 * keep snapshots, copy file contents, or maintain a background ledger.
 *
 * Attribution rules:
 *  1. A successful `write` whose result reports `meta.operation === "create"`
 *     is exact evidence. An `apply_patch` that adds a file is exact evidence
 *     when the tool call succeeded. Edits and updates never qualify.
 *  2. Shell-created files are inferred from the tight [tool/call, tool/result]
 *     window and the file's birth time. A file covered by another session's
 *     shell window (or known to be created by another session's file tool)
 *     is not claimed for this conversation.
 *  3. If sibling session logs cannot be read, shell inference is skipped in
 *     full (fail closed). Exact file-tool evidence is still usable.
 *  4. Only regular files strictly inside the session's working directory are
 *     eligible. DSH home, session storage, symlink escapes and DSH plugin /
 *     skill packages are fenced out.
 */

import { lstat, realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'

import { classifyCandidate, findProtectedAncestor, inside, isRecord } from './fence.js'
import {
  attributeByCreationWindow,
  collectShellWindows,
  listWorkspaceFiles,
  mergeWindows,
} from './shell.js'

const FILE_TOOLS = new Set([
  'write', 'edit', 'str_replace_editor', 'create_file', 'multi_edit', 'apply_patch',
])
const MAX_MEMBERS = 64
const MAX_SIBLINGS = 500
const DEFAULT_SHELL_SLACK_MS = 5000

const normKey = (path) => {
  const value = resolve(path)
  return process.platform === 'win32' ? value.toLowerCase() : value
}

const parseJsonObject = (text) => {
  if (typeof text !== 'string' || text.length === 0) return undefined
  try {
    const parsed = JSON.parse(text)
    return isRecord(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

function argumentsOf(value) {
  if (typeof value === 'string') return parseJsonObject(value)
  return isRecord(value) ? value : undefined
}

function toolResultFailed(event) {
  const data = event?.data
  if (!isRecord(data)) return true
  if (data.error !== undefined) return true
  if (data.message?.isError === true) return true
  return false
}

function resultMeta(event) {
  const data = event?.data
  if (!isRecord(data)) return {}
  if (isRecord(data.message?.meta)) return data.message.meta
  if (isRecord(data.meta)) return data.meta
  return {}
}

function pathFromWrite(name, args, meta) {
  if (typeof meta?.path === 'string' && meta.path.trim() !== '') return meta.path.trim()
  if (!FILE_TOOLS.has(name) || args === undefined) return undefined
  for (const key of ['file_path', 'path']) {
    const value = args[key]
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
  }
  return undefined
}

function applyPatchAdds(args) {
  const input = typeof args?.input === 'string' ? args.input : ''
  if (input === '') return []
  const paths = []
  for (const line of input.split(/\r?\n/)) {
    const match = /^\*\*\* Add File:\s*(.+?)\s*$/.exec(line)
    if (match !== null && match[1] !== '') paths.push(match[1])
  }
  return paths
}

/**
 * Fold a decoded event stream into exact file-creation evidence.
 *
 * @param {readonly object[]} events
 * @returns {{created: Map<string, {tool: string}>, updated: number, delivered: number}}
 */
export function collectFileToolCreations(events) {
  const calls = new Map()
  const created = new Map()
  let updated = 0
  let delivered = 0

  for (const event of Array.isArray(events) ? events : []) {
    if (!isRecord(event) || !isRecord(event.data)) continue
    const data = event.data
    if (event.type === 'tool/call') {
      if (typeof data.callId !== 'string' || data.callId === '') continue
      const args = argumentsOf(data.arguments)
      calls.set(data.callId, { name: String(data.name ?? ''), args })
      if (data.name === 'present' && Array.isArray(args?.files)) delivered += args.files.length
      continue
    }
    if (event.type !== 'tool/result') continue
    const callId = data.message?.toolCallId ?? data.toolCallId
    if (typeof callId !== 'string') continue
    const call = calls.get(callId)
    calls.delete(callId)
    if (call === undefined || !FILE_TOOLS.has(call.name)) continue
    if (toolResultFailed(event)) continue
    const meta = resultMeta(event)

    if (call.name === 'apply_patch') {
      for (const path of applyPatchAdds(call.args)) created.set(path, { tool: 'patch' })
      continue
    }
    if (call.name === 'edit') {
      updated += 1
      continue
    }
    const path = pathFromWrite(call.name, call.args, meta)
    if (path === undefined) continue
    if (meta.operation === 'create') {
      created.set(path, { tool: call.name === 'write' ? 'write' : 'tool' })
    } else {
      updated += 1
    }
  }
  return { created, updated, delivered }
}

/** Read one Session's header and events through the persistence seam. */
export async function readSessionEvents(persistence, sessionId) {
  if (persistence === undefined || typeof persistence.open !== 'function') {
    throw new Error('session persistence is unavailable')
  }
  const handle = await persistence.open(sessionId, 'read')
  try {
    const result = await handle.read()
    const events = Array.isArray(result) ? result : (Array.isArray(result?.events) ? result.events : [])
    return { header: handle.header ?? result?.header, events }
  } finally {
    try {
      await handle.close?.()
    } catch {
      /* read-only handle cleanup is best effort */
    }
  }
}

/**
 * Resolve raw candidate paths to existing regular files and show them as
 * workspace-relative paths. Nothing is written or removed here.
 */
export async function resolveArtifacts({
  candidates,
  cwd,
  sessionRoot,
  extraExcludes = [],
  dshHome,
  protectPackages = true,
}) {
  const workspace = resolve(cwd)
  let resolvedWorkspace
  try {
    resolvedWorkspace = await realpath(workspace)
  } catch {
    return {
      files: [],
      skipped: [...candidates.keys()].map((path) => ({ path, reason: 'workspace-unreadable' })),
      workspace,
    }
  }

  const files = []
  const skipped = []
  const seen = new Set()
  const packageCache = new Map()

  for (const [rawPath, evidence] of candidates) {
    const candidate = isAbsolute(rawPath) ? resolve(rawPath) : resolve(workspace, rawPath)
    const verdict = classifyCandidate({ sessionRoot, cwd: workspace, path: candidate, extraExcludes, dshHome })
    if (!verdict.allowed) {
      skipped.push({ path: candidate, reason: verdict.reason })
      continue
    }
    const target = verdict.target
    const key = normKey(target)
    if (seen.has(key)) continue
    seen.add(key)

    let info
    try {
      info = await lstat(target)
    } catch (error) {
      skipped.push({ path: target, reason: error?.code === 'ENOENT' ? 'already-gone' : 'unreadable' })
      continue
    }
    if (!info.isFile()) {
      skipped.push({ path: target, reason: info.isDirectory() ? 'is-directory' : 'not-a-regular-file' })
      continue
    }
    let real
    try {
      real = await realpath(target)
    } catch {
      skipped.push({ path: target, reason: 'unreadable' })
      continue
    }
    if (real !== resolvedWorkspace && !inside(resolvedWorkspace, real)) {
      skipped.push({ path: target, reason: 'symlink-escapes-workspace' })
      continue
    }
    if (protectPackages) {
      const owner = await findProtectedAncestor(target, resolvedWorkspace, packageCache)
      if (owner !== undefined) {
        skipped.push({ path: target, reason: `inside-package:${owner.marker}` })
        continue
      }
    }
    files.push({
      path: target,
      display: relative(workspace, target).split(sep).join('/'),
      bytes: Number(info.size),
      tool: evidence.tool,
      root: resolvedWorkspace,
    })
  }

  files.sort((left, right) => (left.display < right.display ? -1 : left.display > right.display ? 1 : 0))
  return { files, skipped, workspace }
}

function samePath(left, right) {
  return normKey(left) === normKey(right)
}

/**
 * Discover files created by a root Session and every Session that DSH will
 * delete with it.
 *
 * @param {object} input
 * @param {object} input.persistence - ctx.sessionPersistence
 * @param {readonly string[]} input.memberIds - root and its deletable descendants
 * @param {Map<string, object>} input.headerById - session header index
 * @param {readonly object[]} input.snapshots - persistence.list() snapshots
 * @param {string[]} [input.extraExcludes] - absolute paths never eligible
 * @param {string} [input.dshHome]
 * @param {number} [input.shellSlackMs]
 * @param {boolean} [input.includeShell]
 * @param {boolean} [input.protectPackages]
 */
export async function discoverCreatedFiles({
  persistence,
  memberIds,
  headerById,
  snapshots = [],
  extraExcludes = [],
  dshHome,
  shellSlackMs = DEFAULT_SHELL_SLACK_MS,
  includeShell = true,
  protectPackages = true,
}) {
  const members = uniqueStrings(memberIds).slice(0, MAX_MEMBERS)
  const memberSet = new Set(members)
  const eventCache = new Map()
  const memberSessions = []
  const unreadableMembers = []

  for (const id of members) {
    let events
    try {
      let entry = eventCache.get(id)
      if (entry === undefined) {
        entry = await readSessionEvents(persistence, id)
        eventCache.set(id, entry)
      }
      events = entry.events
    } catch {
      unreadableMembers.push(id)
      continue
    }
    const header = headerById.get(id) ?? eventCache.get(id)?.header
    if (typeof header?.cwd !== 'string' || header.cwd.trim() === '') continue
    memberSessions.push({ id, cwd: resolve(header.cwd), events })
  }

  const files = new Map()
  const skipped = []
  const explicitKeysByCwd = new Map()
  const claims = new Map()

  // Group members by working directory. A conversation tree normally has
  // one cwd, but side conversations can use another one.
  const groups = new Map()
  for (const member of memberSessions) {
    const key = normKey(member.cwd)
    const group = groups.get(key)
    if (group === undefined) groups.set(key, { cwd: member.cwd, members: [member] })
    else group.members.push(member)
  }

  const headerList = []
  const seenHeaders = new Set()
  for (const snapshot of Array.isArray(snapshots) ? snapshots : []) {
    const header = snapshot?.header ?? snapshot
    if (typeof header?.id !== 'string' || seenHeaders.has(header.id)) continue
    seenHeaders.add(header.id)
    headerList.push(header)
  }
  for (const header of headerById.values()) {
    if (typeof header?.id !== 'string' || seenHeaders.has(header.id)) continue
    seenHeaders.add(header.id)
    headerList.push(header)
  }

  // Sibling logs are read once per cwd. Besides the shell windows needed for
  // fail-closed shell inference, their explicit file-tool creations prevent a
  // path that another conversation later recreated from being claimed here.
  const siblingStates = new Map()
  for (const [groupKey, group] of groups) {
    const siblingIds = headerList
      .filter((header) => typeof header.cwd === 'string'
        && samePath(header.cwd, group.cwd)
        && !memberSet.has(String(header.id)))
      .map((header) => String(header.id))
      .slice(0, MAX_SIBLINGS)
    const others = []
    const siblingCreated = new Set()
    let complete = true
    let readable = 0
    let failed = 0
    for (const siblingId of siblingIds) {
      try {
        let entry = eventCache.get(siblingId)
        if (entry === undefined) {
          entry = await readSessionEvents(persistence, siblingId)
          eventCache.set(siblingId, entry)
        }
        others.push(...collectShellWindows(entry.events))
        const siblingEvidence = collectFileToolCreations(entry.events)
        for (const rawPath of siblingEvidence.created.keys()) {
          const abs = isAbsolute(rawPath) ? resolve(rawPath) : resolve(group.cwd, rawPath)
          siblingCreated.add(normKey(abs))
        }
        readable += 1
      } catch {
        complete = false
        failed += 1
      }
    }
    siblingStates.set(groupKey, {
      others: mergeWindows(others.sort((left, right) => left.start - right.start)),
      siblingCreated,
      complete,
      readable,
      failed,
    })
  }

  // Exact file-tool evidence from every member's own log.
  for (const member of memberSessions) {
    const evidence = collectFileToolCreations(member.events)
    const candidates = new Map()
    for (const [rawPath, item] of evidence.created) candidates.set(rawPath, { tool: item.tool })
    const resolved = await resolveArtifacts({
      candidates, cwd: member.cwd, sessionRoot: undefined, extraExcludes, dshHome, protectPackages,
    })
    let keys = explicitKeysByCwd.get(normKey(member.cwd))
    if (keys === undefined) {
      keys = new Set()
      explicitKeysByCwd.set(normKey(member.cwd), keys)
    }
    const siblingState = siblingStates.get(normKey(member.cwd))
    for (const file of resolved.files) {
      const key = normKey(file.path)
      if (siblingState?.siblingCreated.has(key) === true) {
        skipped.push({ path: file.path, reason: 'also-created-by-another-session' })
        continue
      }
      keys.add(key)
      if (!files.has(key)) files.set(key, file)
    }
    skipped.push(...resolved.skipped)
  }

  const shell = {
    enabled: includeShell === true,
    attributed: 0,
    ambiguous: 0,
    siblings: 0,
    unreadableSiblings: 0,
    complete: true,
    declined: null,
  }
  for (const state of siblingStates.values()) {
    shell.siblings += state.readable
    shell.unreadableSiblings += state.failed
    if (!state.complete && shell.declined === null) shell.declined = 'sibling-windows-unavailable'
  }

  if (includeShell) {
    for (const [groupKey, group] of groups) {
      const siblingState = siblingStates.get(groupKey)
      if (siblingState === undefined || siblingState.complete !== true) continue
      const windows = group.members.flatMap((member) => collectShellWindows(member.events))
      const mine = mergeWindows(windows)
      if (mine.length === 0) continue

      let walked
      try {
        walked = await listWorkspaceFiles({
          root: group.cwd,
          workspace: group.cwd,
          sessionRoot: undefined,
          dshHome,
          extraExcludes,
          cache: new Map(),
        })
      } catch {
        continue
      }
      const claimedKeys = explicitKeysByCwd.get(groupKey) ?? new Set()
      const unclaimed = walked.files.filter((path) => {
        const key = normKey(path)
        return !claimedKeys.has(key) && !siblingState.siblingCreated.has(key)
      })

      const attributed = await attributeByCreationWindow({
        mine,
        others: siblingState.others,
        files: unclaimed,
        slackMs: shellSlackMs,
      })
      shell.attributed += attributed.created.length
      shell.ambiguous += attributed.ambiguous.length
      const candidateMap = new Map(attributed.created.map((path) => [path, { tool: 'shell' }]))
      const resolved = await resolveArtifacts({
        candidates: candidateMap, cwd: group.cwd, sessionRoot: undefined, extraExcludes, dshHome, protectPackages,
      })
      skipped.push(...resolved.skipped)
      for (const file of resolved.files) {
        const key = normKey(file.path)
        const previous = claims.get(key)
        if (previous !== undefined && previous !== groupKey) {
          // Two different cwd windows claimed the same path; neither is safe.
          files.delete(key)
          claims.set(key, 'ambiguous')
          shell.ambiguous += 1
          continue
        }
        if (claims.get(key) === 'ambiguous') continue
        claims.set(key, groupKey)
        files.set(key, file)
      }
    }
  }

  const list = [...files.values()].filter(Boolean)
  list.sort((left, right) => (left.display < right.display ? -1 : left.display > right.display ? 1 : 0))
  return {
    files: list,
    skipped,
    unreadableMembers,
    shell,
    updatedIgnored: memberSessions.reduce((sum, member) => sum + collectFileToolCreations(member.events).updated, 0),
  }
}

function uniqueStrings(values) {
  const seen = new Set()
  const out = []
  for (const value of Array.isArray(values) ? values : []) {
    const text = typeof value === 'string' ? value : ''
    if (text === '' || seen.has(text)) continue
    seen.add(text)
    out.push(text)
  }
  return out
}
