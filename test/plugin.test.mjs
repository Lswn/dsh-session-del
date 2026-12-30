import test from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { lstat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { collectFileToolCreations, discoverCreatedFiles } from '../lib/attribution.js'
import { OwnershipStore, sha256Hex } from '../lib/ownership-store.js'
import { removePreviewedFiles } from '../lib/remove.js'
import { createRuntime } from '../index.js'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function makeTempRoot(label) {
  return mkdtempSync(join(tmpdir(), `dsh-sfd-${label}-`))
}

function call(id, name, args, time = Date.now()) {
  return {
    type: 'tool/call',
    time,
    data: { callId: id, name, arguments: JSON.stringify(args), turn: 1, step: 1 },
  }
}

function writeResult(id, { operation = 'create', path, failed = false, time = Date.now() } = {}) {
  return {
    type: 'tool/result',
    time,
    data: {
      message: {
        role: 'tool',
        toolCallId: id,
        isError: failed,
        ...(operation === undefined ? {} : { meta: { operation, path } }),
      },
    },
  }
}

function shellEvents(id, name, start, end) {
  return [
    { type: 'tool/call', time: start, data: { name, callId: id, arguments: '{}' } },
    { type: 'tool/result', time: end, data: { message: { role: 'tool', toolCallId: id } } },
  ]
}

function identityOf(info) {
  return {
    size: info.size.toString(),
    mtimeNs: info.mtimeNs.toString(),
    birthtimeNs: info.birthtimeNs.toString(),
    dev: info.dev.toString(),
    ino: info.ino.toString(),
  }
}

test('collectFileToolCreations accepts only explicit creation evidence', () => {
  const events = [
    call('w1', 'write', { file_path: 'C:\\ws\\created.txt', content: 'x' }),
    writeResult('w1', { operation: 'create', path: 'C:\\ws\\created.txt' }),
    call('w2', 'write', { file_path: 'C:\\ws\\existing.txt', content: 'x' }),
    writeResult('w2', { operation: 'update', path: 'C:\\ws\\existing.txt' }),
    call('e1', 'edit', { file_path: 'C:\\ws\\edited.txt', old_string: 'a', new_string: 'b' }),
    { type: 'tool/result', data: { message: { toolCallId: 'e1', isError: false, meta: { path: 'C:\\ws\\edited.txt' } } } },
    call('p1', 'apply_patch', { input: '*** Begin Patch\n*** Add File: C:\\ws\\added.txt\n+hello\n*** End Patch' }),
    { type: 'tool/result', data: { message: { toolCallId: 'p1', isError: false, meta: { diffs: [] } } } },
    call('p2', 'apply_patch', { input: '*** Begin Patch\n*** Add File: C:\\ws\\failed.txt\n+no\n*** End Patch' }),
    { type: 'tool/result', data: { message: { toolCallId: 'p2', isError: true } } },
    call('w3', 'write', { file_path: 'C:\\ws\\failed-write.txt', content: 'x' }),
    writeResult('w3', { operation: 'create', path: 'C:\\ws\\failed-write.txt', failed: true }),
  ]
  const evidence = collectFileToolCreations(events)
  assert.deepEqual([...evidence.created.keys()].sort(), ['C:\\ws\\added.txt', 'C:\\ws\\created.txt'])
  assert.equal(evidence.updated, 2)
})

test('discoverCreatedFiles combines exact evidence with unique shell windows', async () => {
  const root = makeTempRoot('discover')
  const work = join(root, 'workspace')
  const home = join(root, 'home')
  mkdirSync(work, { recursive: true })
  mkdirSync(home, { recursive: true })

  const existing = join(work, 'existing.txt')
  const modified = join(work, 'modified.txt')
  writeFileSync(existing, 'old')
  writeFileSync(modified, 'old')
  await sleep(45)

  const toolCreated = join(work, 'tool-created.txt')
  const shellCreated = join(work, 'shell-created.txt')
  writeFileSync(toolCreated, 'tool')
  writeFileSync(shellCreated, 'shell')
  const shellBirth = statSync(shellCreated).birthtimeMs
  await sleep(55)
  const ambiguous = join(work, 'ambiguous.txt')
  writeFileSync(ambiguous, 'ambiguous')
  const ambiguousBirth = statSync(ambiguous).birthtimeMs
  assert.ok(ambiguousBirth > shellBirth, 'test needs distinct birth times')

  const siblingCreated = join(work, 'sibling-tool.txt')
  writeFileSync(siblingCreated, 'sibling')
  const packageDir = join(work, 'protected-package')
  mkdirSync(packageDir, { recursive: true })
  const packageMarker = join(packageDir, 'cordis.patch.yml')
  const packageFile = join(packageDir, 'index.js')
  writeFileSync(packageMarker, '- insert: []\n')
  writeFileSync(packageFile, 'export {}\n')
  const outside = join(root, 'outside.txt')
  writeFileSync(outside, 'outside')

  const writes = (id, path, operation = 'create') => [
    call(id, 'write', { file_path: path, content: 'x' }),
    writeResult(id, { operation, path }),
  ]
  const eventsA = [
    ...writes('w-tool', toolCreated),
    ...writes('w-modified', modified, 'update'),
    ...writes('w-package-marker', packageMarker),
    ...writes('w-package-file', packageFile),
    ...writes('w-outside', outside),
    ...shellEvents('sh-a', 'pwsh', Math.floor(shellBirth), Math.ceil(ambiguousBirth)),
  ]
  const eventsB = [
    ...writes('w-sibling', siblingCreated),
    ...shellEvents('sh-b', 'pwsh', Math.floor(ambiguousBirth), Math.ceil(ambiguousBirth)),
  ]
  const headerById = new Map([
    ['A', { id: 'A', cwd: work, createdAt: 1 }],
    ['B', { id: 'B', cwd: work, createdAt: 2 }],
  ])
  const snapshots = [
    { header: headerById.get('A'), sizeBytes: 10 },
    { header: headerById.get('B'), sizeBytes: 10 },
  ]
  const data = new Map([['A', eventsA], ['B', eventsB]])
  const persistence = {
    async open(id) {
      return {
        header: headerById.get(id),
        async read() { return { events: data.get(id) ?? [] } },
        async close() {},
      }
    },
  }

  const result = await discoverCreatedFiles({
    persistence,
    memberIds: ['A'],
    headerById,
    snapshots,
    dshHome: home,
    shellSlackMs: 0,
  })
  assert.deepEqual(result.files.map((file) => file.display).sort(), [
    'shell-created.txt',
    'tool-created.txt',
  ])
  assert.equal(result.unreadableMembers.length, 0)
  assert.equal(result.shell.complete, true)
  assert.equal(result.shell.ambiguous, 1)
  assert.equal(result.updatedIgnored, 1)
  assert.ok(existsSync(existing) && existsSync(modified))
  rmSync(root, { recursive: true, force: true })
})

test('preview then delete removes the session first and only unchanged previewed files', async () => {
  const root = makeTempRoot('host')
  const home = join(root, 'home')
  const work = join(root, 'workspace')
  mkdirSync(home, { recursive: true })
  mkdirSync(work, { recursive: true })
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = home

  const created = join(work, 'created.txt')
  const changed = join(work, 'changed.txt')
  const logged = join(work, 'logged.txt')
  writeFileSync(created, 'created')
  writeFileSync(changed, 'before')
  writeFileSync(logged, 'watched by the plugin')
  const preexistingLog = new OwnershipStore({ dshHome: home })
  await preexistingLog.append(work, [{
    t: Date.now(),
    p: 'logged.txt',
    s: 's1',
    o: 'c',
    z: statSync(logged).size,
    h: sha256Hex(readFileSync(logged)),
  }])
  const events = [
    call('w1', 'write', { file_path: created, content: 'x' }),
    writeResult('w1', { operation: 'create', path: created }),
    call('w2', 'write', { file_path: changed, content: 'x' }),
    writeResult('w2', { operation: 'create', path: changed }),
  ]
  const header = { id: 's1', version: 5, createdAt: Date.now(), cwd: work }
  const snapshot = { header, sizeBytes: 128, revision: 'r1', location: undefined }
  const snapshots = new Map([['s1', snapshot]])
  const projections = new Map([['s1', { rows: { title: 'test' } }]])
  const eventsSeen = []
  const handlers = new Map()
  let fileExistedWhenConversationDeleted = false
  const persistence = {
    async stat(id) { return snapshots.get(id) },
    async list() { return [...snapshots.values()] },
    capabilities() { return { delete: true } },
    async open(id) {
      return {
        header: snapshots.get(id)?.header,
        async read() {
          assert.equal(id, 's1')
          return { events }
        },
        async close() {},
      }
    },
  }
  const registry = {
    async deleteSession(id) {
      assert.equal(id, 's1')
      fileExistedWhenConversationDeleted = existsSync(created) && existsSync(changed)
      snapshots.delete(id)
      return [id]
    },
  }
  const sessions = { get() { return undefined }, list() { return [] } }
  const table = {
    get(id) { return projections.get(id) },
    async delete(id) { return projections.delete(id) },
  }
  const services = {
    workspaceRegistry: registry,
    sessionPersistence: persistence,
    sessions,
    sessionProjectionCache: { table },
    agents: { get() { return undefined }, list() { return [] } },
  }
  const ctx = {
    workspaceRegistry: registry,
    sessionPersistence: persistence,
    agents: services.agents,
    logger: { warn() {}, info() {}, error() {} },
    get(name) { return services[name] },
    on(name, handler) {
      if (!handlers.has(name)) handlers.set(name, new Set())
      handlers.get(name).add(handler)
      return () => handlers.get(name)?.delete(handler)
    },
    emit(name, ...args) { eventsSeen.push([name, ...args]) },
  }

  try {
    const runtime = createRuntime(ctx)
    const previewResponse = await runtime.dispatch('preview', {
      sessionId: 's1',
      displayTitle: 'Test',
    })
    assert.equal(previewResponse.ok, true)
    const preview = previewResponse.value
    assert.equal(preview.canDelete, true)
    assert.equal(preview.fileCount, 3)
    assert.deepEqual(preview.files.map((file) => file.display).sort(), ['changed.txt', 'created.txt', 'logged.txt'])
    assert.equal(preview.files.find((file) => file.display === 'logged.txt')?.tool, 'log')
    assert.equal(typeof preview.previewToken, 'string')

    // A file edited after preview must not be removed, while the untouched one is.
    writeFileSync(changed, 'changed after preview')
    const deleteResponse = await runtime.dispatch('delete', {
      sessionId: 's1',
      displayTitle: 'Test',
      previewToken: preview.previewToken,
    })
    assert.equal(deleteResponse.ok, true)
    const value = deleteResponse.value
    assert.equal(value.removedFiles, 2)
    assert.equal(value.removedDirectories, 0)
    assert.equal(value.skippedFiles, 1)
    assert.equal(value.failedFiles, 0)
    assert.equal(value.fileSkipped[0]?.reason, 'changed-since-preview')
    assert.deepEqual(value.cleanupWarnings, [])
    assert.equal(fileExistedWhenConversationDeleted, true)
    assert.equal(existsSync(created), false)
    assert.equal(existsSync(logged), false)
    assert.equal(existsSync(changed), true)
    assert.equal(readFileSync(changed, 'utf8'), 'changed after preview')
    assert.equal(snapshots.has('s1'), false)
    assert.equal(projections.has('s1'), false)
    const afterCleanup = new OwnershipStore({ dshHome: home })
    assert.equal(await afterCleanup.lastRecord(work, 'logged.txt'), undefined)
    assert.ok(eventsSeen.some(([name, id]) => name === 'api-session/removed' && id === 's1'))

    const stale = await runtime.dispatch('delete', {
      sessionId: 's1',
      displayTitle: 'Test',
      previewToken: preview.previewToken,
    })
    assert.equal(stale.ok, false)
    assert.equal(stale.error.code, 'preview-expired')
    runtime.dispose?.()
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    rmSync(root, { recursive: true, force: true })
  }
})

test('removePreviewedFiles refuses a file changed after preview', async () => {
  const root = makeTempRoot('remove')
  const work = join(root, 'work')
  const outside = join(root, 'outside')
  mkdirSync(work, { recursive: true })
  mkdirSync(outside, { recursive: true })
  const normal = join(work, 'normal.txt')
  writeFileSync(normal, 'a')
  const changed = join(work, 'changed.txt')
  writeFileSync(changed, 'a')
  let info = await lstat(normal, { bigint: true })
  const normalFile = {
    path: normal, display: 'normal.txt', root: work, identity: identityOf(info),
  }
  info = await lstat(changed, { bigint: true })
  const changedFile = {
    path: changed, display: 'changed.txt', root: work, identity: identityOf(info),
  }
  writeFileSync(changed, 'b'.repeat(50))
  const result = await removePreviewedFiles([normalFile, changedFile], {
    dshHome: join(root, 'home'),
    extraExcludes: [],
  })
  assert.equal(result.removedCount, 1)
  assert.equal(result.removedBytes, 1)
  assert.equal(result.failedCount, 0)
  assert.equal(result.skippedCount, 1)
  assert.equal(existsSync(normal), false)
  assert.equal(existsSync(changed), true)
  rmSync(root, { recursive: true, force: true })
})

test('removePreviewedFiles removes only directories emptied by the removed files', async () => {
  const root = makeTempRoot('prune')
  const work = join(root, 'work')
  const home = join(root, 'home')
  mkdirSync(home, { recursive: true })
  mkdirSync(join(work, 'a', 'b'), { recursive: true })
  writeFileSync(join(work, 'a', 'b', 'deep.txt'), 'x')
  writeFileSync(join(work, 'a', 'keep.txt'), 'keep')
  mkdirSync(join(work, 'x', 'y'), { recursive: true })
  writeFileSync(join(work, 'x', 'y', 'one.txt'), '1')
  writeFileSync(join(work, 'x', 'y', 'two.txt'), '2')
  mkdirSync(join(work, 'z'), { recursive: true })
  writeFileSync(join(work, 'z', 'file.txt'), 'f')
  writeFileSync(join(work, 'z', 'other.txt'), 'o')
  mkdirSync(join(work, 'already-empty'), { recursive: true })
  writeFileSync(join(work, 'top.txt'), 't')
  mkdirSync(join(work, 'excluded'), { recursive: true })
  writeFileSync(join(work, 'excluded', 'f.txt'), 'e')
  const files = []
  for (const rel of [
    'a/b/deep.txt', 'x/y/one.txt', 'x/y/two.txt', 'z/file.txt', 'top.txt', 'excluded/f.txt',
  ]) {
    const info = await lstat(join(work, rel), { bigint: true })
    files.push({
      path: join(work, rel),
      display: rel,
      root: work,
      identity: identityOf(info),
    })
  }
  const result = await removePreviewedFiles(files, {
    dshHome: home,
    extraExcludes: [join(work, 'excluded')],
  })
  assert.equal(result.removedCount, 5)
  assert.equal(result.removedDirectoryCount, 3)
  assert.deepEqual([...result.removedDirectories].sort(), ['a/b', 'x', 'x/y'])
  assert.equal(existsSync(join(work, 'a', 'b')), false)
  assert.equal(existsSync(join(work, 'a', 'keep.txt')), true)
  assert.equal(existsSync(join(work, 'a')), true)
  assert.equal(existsSync(join(work, 'x')), false)
  assert.equal(existsSync(join(work, 'z', 'file.txt')), false)
  assert.equal(existsSync(join(work, 'z', 'other.txt')), true)
  assert.equal(existsSync(join(work, 'already-empty')), true)
  assert.equal(existsSync(join(work, 'top.txt')), false)
  assert.equal(existsSync(work), true)
  assert.equal(existsSync(join(work, 'excluded', 'f.txt')), true)
  assert.equal(result.skippedCount, 1)
  assert.equal(result.skipped[0]?.reason, 'excluded')
  rmSync(root, { recursive: true, force: true })
})

test('session-stop releases a live Agent whose handle predates this plugin instance', async () => {
  const effectSymbol = Symbol.for('cordis.effect')
  const live = new Map([['preloaded', { id: 'preloaded' }], ['other', { id: 'other' }]])
  const disposed = []
  let otherDisposed = false
  const targetDisposer = async () => {
    disposed.push('preloaded')
    live.delete('preloaded')
  }
  targetDisposer[effectSymbol] = { label: 'agentLoop.lifecycle(preloaded)', children: [] }
  const otherDisposer = async () => { otherDisposed = true }
  otherDisposer[effectSymbol] = { label: 'agentLoop.lifecycle(other)', children: [] }
  const fibers = [
    { _disposables: new Set([otherDisposer]) },
    { _disposables: new Set([targetDisposer]) },
  ]
  const handlers = new Map()
  const ctx = {
    agents: {
      get: (id) => live.get(id),
      list: () => [...live.values()],
    },
    registry: {
      forEach(callback) {
        callback({ fibers })
      },
    },
    logger: { warn() {}, info() {}, error() {} },
    get() { return undefined },
    on(name, handler) {
      if (!handlers.has(name)) handlers.set(name, new Set())
      handlers.get(name).add(handler)
      return () => handlers.get(name)?.delete(handler)
    },
    emit() {},
  }
  const runtime = createRuntime(ctx)
  try {
    for (const handler of handlers.get('workspace/session-stop') ?? []) {
      await handler({ sessionIds: ['preloaded'] })
    }
    assert.deepEqual(disposed, ['preloaded'])
    assert.equal(live.has('preloaded'), false)
    assert.equal(live.has('other'), true)
    assert.equal(otherDisposed, false)
  } finally {
    runtime.dispose?.()
  }
})

test('session-stop still disposes a tracked handle returned by agents.create', async () => {
  const live = new Map()
  let handleDisposed = false
  const handlers = new Map()
  const ctx = {
    agents: {
      get: (id) => live.get(id),
      list: () => [...live.values()],
      async create() {
        const agent = { id: 'tracked' }
        live.set('tracked', agent)
        return {
          agent,
          async dispose() {
            handleDisposed = true
            live.delete('tracked')
          },
        }
      },
    },
    logger: { warn() {}, info() {}, error() {} },
    get() { return undefined },
    on(name, handler) {
      if (!handlers.has(name)) handlers.set(name, new Set())
      handlers.get(name).add(handler)
      return () => handlers.get(name)?.delete(handler)
    },
    emit() {},
  }
  const runtime = createRuntime(ctx)
  try {
    const handle = await ctx.agents.create()
    assert.equal(handle.agent.id, 'tracked')
    for (const handler of handlers.get('workspace/session-stop') ?? []) {
      await handler({ sessionIds: ['tracked'] })
    }
    assert.equal(handleDisposed, true)
    assert.equal(live.has('tracked'), false)
  } finally {
    runtime.dispose?.()
  }
})
