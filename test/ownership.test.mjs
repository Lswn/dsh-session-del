import test from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { OwnershipStore, sha256Hex } from '../lib/ownership-store.js'
import { FileOwnershipWatcher } from '../lib/ownership-watcher.js'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitFor(predicate, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (await predicate()) return true
    if (Date.now() >= deadline) return false
    await sleep(60)
  }
}

test('ownership log is metadata-only, detects size/hash changes, and removes deleted sessions', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-sfd-store-'))
  try {
    const home = join(root, 'home')
    const work = join(root, 'workspace')
    mkdirSync(home, { recursive: true })
    mkdirSync(work, { recursive: true })
    const a = join(work, 'a.txt')
    const b = join(work, 'b.txt')
    writeFileSync(a, 'secret-content-a')
    writeFileSync(b, 'secret-content-b')
    const store = new OwnershipStore({ dshHome: home })
    await store.append(work, [
      { t: Date.now(), p: 'a.txt', s: 's1', o: 'c', z: statSync(a).size, h: sha256Hex(readFileSync(a)) },
      { t: Date.now(), p: 'b.txt', s: 's1', o: 'c', z: statSync(b).size, h: sha256Hex(readFileSync(b)) },
    ])
    const ledger = readFileSync(store.fileFor(work), 'utf8')
    assert.equal(ledger.includes('secret-content'), false)
    assert.ok(ledger.includes('"o":"c"'))
    assert.ok(ledger.includes('"w":'))

    let discovered = await store.discoverCandidates({ memberIds: ['s1'], dshHome: home })
    assert.deepEqual(discovered.files.map((file) => file.display).sort(), ['a.txt', 'b.txt'])
    assert.ok(discovered.files.every((file) => file.tool === 'log'))

    writeFileSync(b, 'secret-content-b changed')
    discovered = await store.discoverCandidates({ memberIds: ['s1'], dshHome: home })
    assert.deepEqual(discovered.files.map((file) => file.display), ['a.txt'])
    assert.ok(discovered.skipped.some((item) => item.reason === 'changed-since-ownership-log'))

    assert.ok((await store.removeSessions(['s1'])) >= 2)
    const fresh = new OwnershipStore({ dshHome: home })
    assert.equal(await fresh.lastRecord(work, 'a.txt'), undefined)
    assert.equal(existsSync(store.fileFor(work)), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('ownership log keeps a file touched by another session out of both sessions candidates', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-sfd-shared-'))
  try {
    const home = join(root, 'home')
    const work = join(root, 'workspace')
    mkdirSync(home, { recursive: true })
    mkdirSync(work, { recursive: true })
    const shared = join(work, 'shared.txt')
    writeFileSync(shared, 'shared')
    const z = statSync(shared).size
    const h = sha256Hex(readFileSync(shared))
    const store = new OwnershipStore({ dshHome: home })
    await store.append(work, [
      { t: Date.now(), p: 'shared.txt', s: 's1', o: 'c', z, h },
      { t: Date.now(), p: 'shared.txt', s: 's2', o: 'm', z, h },
    ])
    const forS1 = await store.discoverCandidates({ memberIds: ['s1'], dshHome: home })
    const forS2 = await store.discoverCandidates({ memberIds: ['s2'], dshHome: home })
    assert.equal(forS1.files.length, 0)
    assert.ok(forS1.skipped.some((item) => item.reason === 'touched-by-another-session'))
    assert.equal(forS2.files.length, 0)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('watcher logs real filesystem creations and modifications for a running session', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-sfd-watch-'))
  let watcher = null
  try {
    const home = join(root, 'home')
    const work = join(root, 'work')
    const pluginDir = join(root, 'plugin')
    mkdirSync(home, { recursive: true })
    mkdirSync(work, { recursive: true })
    mkdirSync(pluginDir, { recursive: true })
    const workspace = { id: 'w1', defaultEnvironmentId: 'e1', sessionIds: ['s1'] }
    const environments = {
      require(id) {
        return id === 'e1' ? { resources: [{ kind: 'dir', path: work }] } : undefined
      },
    }
    const registry = {
      list: () => [workspace],
      resolveBySession: (id) => (id === 's1' ? workspace : undefined),
      environments,
    }
    let running = true
    const agents = {
      list: () => (running
        ? [{ id: 's1', status: 'running', session: { header: { id: 's1', cwd: work, origin: null } } }]
        : []),
    }
    const persistence = {
      list: async () => [{ header: { id: 's1', cwd: work, origin: null } }],
    }
    const services = { workspaceRegistry: registry, agents, sessionPersistence: persistence }
    const ctx = {
      sessionPersistence: persistence,
      get(name) { return services[name] },
      on() { return () => {} },
      logger: { warn() {} },
    }
    const store = new OwnershipStore({ dshHome: home })
    watcher = new FileOwnershipWatcher({ ctx, store, pluginRoot: pluginDir, dshHome: home, logger: ctx.logger })
    await watcher.start()

    const watched = join(work, 'watched.txt')
    writeFileSync(watched, 'first')
    assert.equal(await waitFor(async () => (await store.lastRecord(work, 'watched.txt')) !== undefined), true)
    let found = await store.discoverCandidates({ memberIds: ['s1'], dshHome: home })
    assert.deepEqual(found.files.map((file) => file.display), ['watched.txt'])

    writeFileSync(watched, 'second version')
    assert.equal(await waitFor(async () => {
      const last = await store.lastRecord(work, 'watched.txt')
      return last?.h === sha256Hex(Buffer.from('second version'))
    }), true)
    found = await store.discoverCandidates({ memberIds: ['s1'], dshHome: home })
    assert.deepEqual(found.files.map((file) => file.display), ['watched.txt'])

    running = false
    watcher.attribution.lastRunning.clear()
    watcher.attribution.grace.clear()
    const unowned = join(work, 'unowned.txt')
    writeFileSync(unowned, 'not owned')
    await sleep(400)
    assert.equal(await store.lastRecord(work, 'unowned.txt'), undefined)
  } finally {
    if (watcher !== null) await watcher.stop()
    rmSync(root, { recursive: true, force: true })
  }
})
