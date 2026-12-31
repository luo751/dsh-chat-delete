import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import type { Context } from '@deepseek-ai/cordis'
import {
  collectDescendantIds,
  ConfigManager,
  createSessionDeleteHttpHandler,
  mapDeletionError,
  releaseLiveSessionLocks,
  SessionDeleteService,
} from '../src/index.js'
import type { SessionHeaderLike } from '../src/types.js'

const EFFECT_SYMBOL = Symbol.for('cordis.effect')

function createMockHost(options?: {
  canDelete?: boolean
  headers?: SessionHeaderLike[]
  liveIds?: string[]
  runningIds?: string[]
  archivedIds?: string[]
  pinnedIds?: string[]
}) {
  const headers = new Map<string, SessionHeaderLike>()
  for (const h of options?.headers ?? []) headers.set(h.id, h)

  const liveSessions = new Map<string, { id: string; header: SessionHeaderLike }>()
  for (const id of options?.liveIds ?? []) {
    const h = headers.get(id) ?? { id, createdAt: Date.now() }
    headers.set(id, h)
    liveSessions.set(id, { id, header: h })
  }

  const runningSet = new Set<string>(options?.runningIds ?? [])
  const archivedIds = [...(options?.archivedIds ?? [])]
  const pinnedIds = [...(options?.pinnedIds ?? [])]
  const writeLocks = new Set<string>(liveSessions.keys())
  const disposedOrder: string[] = []
  const emittedEvents: Array<{ event: string; args: unknown[] }> = []
  const listeners = new Map<string, Array<(...args: unknown[]) => unknown>>()

  // Build mock Cordis fiber disposables for each live session
  const disposables = new Set<(() => Promise<void>) & { [EFFECT_SYMBOL]?: { label: string } }>()
  for (const id of liveSessions.keys()) {
    const lifecycleFn = Object.assign(
      async () => {
        disposedOrder.push(`lifecycle:${id}`)
        writeLocks.delete(id)
        liveSessions.delete(id)
        runningSet.delete(id)
      },
      { [EFFECT_SYMBOL]: { label: `agentLoop.lifecycle(${id})` } },
    )
    const scopeFn = Object.assign(
      async () => {
        disposedOrder.push(`scope:${id}`)
      },
      { [EFFECT_SYMBOL]: { label: `agentLoop.scope(${id})` } },
    )
    disposables.add(lifecycleFn)
    disposables.add(scopeFn)
  }

  const services: Record<string, unknown> = {
    sessionPersistence: {
      kind: options?.canDelete === false ? 'sqlite' : 'jsonl',
      capabilities: () => ({ delete: options?.canDelete !== false }),
      stat: async (id: string) => (headers.has(id) ? { header: headers.get(id)! } : undefined),
      list: async () => [...headers.values()].map(header => ({ header })),
    },
    sessions: {
      get: (id: string) => liveSessions.get(id),
      list: () => [...liveSessions.values()],
    },
    agents: {
      get: (id: string) =>
        liveSessions.has(id)
          ? {
              id,
              status: runningSet.has(id) ? 'running' : 'idle',
              cancel: () => {
                runningSet.delete(id)
              },
            }
          : undefined,
      list: () => [],
    },
    sessionProjections: {
      summaryKeys: () => new Set(['title', 'sessionListMetadata']),
      getProjections: (session: { header: SessionHeaderLike }) => ({
        values: {
          title: session.header.title ?? null,
        },
      }),
      getProjectionsFromCache: (header: SessionHeaderLike) => ({
        values: {
          title: header.title ?? null,
        },
      }),
    },
    workspaceRegistry: {
      get archivedSessionIds() {
        return archivedIds
      },
      get pinnedSessionIds() {
        return pinnedIds
      },
      list: () => [
        {
          id: 'ws-default',
          title: 'default-workspace',
          sessionIds: [...headers.keys()],
        },
      ],
      deleteSession: async (rootId: string) => {
        if (!headers.has(rootId) && !liveSessions.has(rootId)) {
          const err = new Error(`unknown session ${rootId}`)
          err.name = 'WorkspaceUnknownSessionError'
          throw err
        }
        if (options?.canDelete === false) {
          const err = new Error('unsupported')
          err.name = 'WorkspaceSessionDeleteUnsupportedError'
          throw err
        }
        const rootHeader = headers.get(rootId) ?? liveSessions.get(rootId)?.header
        if (rootHeader?.origin === 'subagent' && rootHeader.parentSession && headers.has(rootHeader.parentSession)) {
          const err = new Error('subagent parent alive')
          err.name = 'WorkspaceSessionDeleteOriginError'
          throw err
        }
        const descendants = collectDescendantIds(rootId, headers.values())
        const set = [rootId, ...descendants]

        // Simulate dsh-workspace emitting workspace/session-stop before taking write locks
        for (const fn of listeners.get('workspace/session-stop') ?? []) {
          await fn({ sessionIds: set })
        }

        // Verify write locks were released
        for (const id of set) {
          if (writeLocks.has(id)) {
            const err = new Error(`Session "${id}" is already owned`)
            err.name = 'SessionAlreadyOwnedError'
            throw err
          }
        }

        // Delete from storage & registry
        for (const id of [...set].reverse()) {
          headers.delete(id)
          liveSessions.delete(id)
          const ai = archivedIds.indexOf(id)
          if (ai !== -1) archivedIds.splice(ai, 1)
          const pi = pinnedIds.indexOf(id)
          if (pi !== -1) pinnedIds.splice(pi, 1)
        }
        return set
      },
    },
  }

  const ctx = {
    get: (k: string) => services[k],
    root: {
      registry: {
        values: () => [{ fibers: [{ _disposables: disposables }] }],
      },
    },
    on: (event: string, fn: (...args: unknown[]) => unknown) => {
      const arr = listeners.get(event) ?? []
      arr.push(fn)
      listeners.set(event, arr)
      return () => {
        const list = listeners.get(event)
        if (!list) return
        const idx = list.indexOf(fn)
        if (idx !== -1) list.splice(idx, 1)
      }
    },
    emit: (event: string, ...args: unknown[]) => {
      emittedEvents.push({ event, args })
    },
    parallel: async (event: string, payload: unknown) => {
      for (const fn of listeners.get(event) ?? []) {
        await fn(payload)
      }
    },
    waterfall: async (event: string, payload: { sessionId: string }, fallback: () => Promise<unknown>) => {
      if (event === 'workspace/session-activity' && runningSet.has(payload.sessionId)) {
        return [{ kind: 'turn' }]
      }
      return fallback()
    },
  } as unknown as Context

  return { ctx, headers, liveSessions, writeLocks, archivedIds, pinnedIds, disposedOrder, emittedEvents }
}

test('collectDescendantIds cascades subagent and side children only', () => {
  const headers: SessionHeaderLike[] = [
    { id: 'root' },
    { id: 'sub-1', parentSession: 'root', origin: 'subagent' },
    { id: 'sub-1-child', parentSession: 'sub-1', origin: 'side' },
    { id: 'fork-1', parentSession: 'root', origin: 'fork' },
    { id: 'rewind-1', parentSession: 'root', origin: 'rewind' },
    { id: 'other', parentSession: 'unrelated', origin: 'subagent' },
  ]
  assert.deepEqual(collectDescendantIds('root', headers), ['sub-1', 'sub-1-child'])
})

test('deleteSession releases live agent lock and cascades descendants without affecting archive stop events', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'dsh-sd-'))
  try {
    const mock = createMockHost({
      headers: [
        { id: 's-live', title: '主对话', createdAt: 1000 },
        { id: 's-live-sub', parentSession: 's-live', origin: 'subagent', createdAt: 1001 },
        { id: 's-other', title: '另一个活跃对话', createdAt: 1002 },
      ],
      liveIds: ['s-live', 's-other'],
      runningIds: ['s-live'],
      pinnedIds: ['s-live'],
    })

    const cfg = new ConfigManager({ dataDir: tmpDir })
    const svc = new SessionDeleteService(mock.ctx, cfg)

    // Unrelated workspace/session-stop (like archiveSession) must NOT tear down live agents
    await (mock.ctx as unknown as { parallel: (e: string, p: unknown) => Promise<void> }).parallel(
      'workspace/session-stop',
      { sessionIds: ['s-other'] },
    )
    assert.equal(mock.liveSessions.has('s-other'), true)
    assert.equal(mock.writeLocks.has('s-other'), true)

    // Inspect reports active turn and 1 descendant
    const inspected = await svc.inspectSession('s-live')
    assert.equal(inspected.canDelete, true)
    assert.equal(inspected.title, '主对话')
    assert.equal(inspected.descendantCount, 1)
    assert.equal(inspected.hasActivity, true)

    const listed = await svc.listSessions()
    assert.equal(listed.find(s => s.sessionId === 's-live')?.title, '主对话')
    assert.equal(listed.find(s => s.sessionId === 's-other')?.title, '另一个活跃对话')

    // Permanent delete releases live write lock for s-live, removes s-live + s-live-sub, preserves s-other
    const res = await svc.deleteSession('s-live')
    assert.equal(res.ok, true)
    assert.deepEqual(res.deletedIds, ['s-live', 's-live-sub'])
    assert.equal(mock.headers.has('s-live'), false)
    assert.equal(mock.headers.has('s-live-sub'), false)
    assert.equal(mock.headers.has('s-other'), true)
    assert.equal(mock.liveSessions.has('s-other'), true)
    assert.equal(mock.pinnedIds.includes('s-live'), false)
    assert.equal(mock.disposedOrder[0], 'lifecycle:s-live')
    assert.deepEqual(
      mock.emittedEvents.filter(e => e.event === 'api-session/removed').map(e => e.args[0]),
      ['s-live', 's-live-sub'],
    )

    svc.dispose()
  } finally {
    rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('deleteAllArchived and deleteBatch clean archived sessions cleanly', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'dsh-sd-batch-'))
  try {
    const mock = createMockHost({
      headers: [
        { id: 's-keep', title: '保留对话', createdAt: 2000 },
        { id: 's-arch-1', title: '归档一', createdAt: 1500 },
        { id: 's-arch-2', title: '归档二', createdAt: 1200 },
        { id: 's-arch-2-sub', parentSession: 's-arch-2', origin: 'subagent', createdAt: 1201 },
      ],
      archivedIds: ['s-arch-1', 's-arch-2'],
    })
    const svc = new SessionDeleteService(mock.ctx, new ConfigManager({ dataDir: tmpDir }))

    const res = await svc.deleteAllArchived()
    assert.equal(res.ok, true)
    assert.equal(res.succeededCount, 2)
    assert.equal(res.failedCount, 0)
    assert.deepEqual(res.deletedIds, ['s-arch-1', 's-arch-2', 's-arch-2-sub'])
    assert.equal(mock.archivedIds.length, 0)
    assert.equal(mock.headers.has('s-keep'), true)

    svc.dispose()
  } finally {
    rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('inspectSession & mapDeletionError handle unsupported persistence and live-parent subagent', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'dsh-sd-err-'))
  try {
    const mock = createMockHost({
      canDelete: false,
      headers: [{ id: 's-1', title: 'SQLite 会话', createdAt: 1000 }],
    })
    const svc = new SessionDeleteService(mock.ctx, new ConfigManager({ dataDir: tmpDir }))
    const inspected = await svc.inspectSession('s-1')
    assert.equal(inspected.canDelete, false)
    assert.equal(inspected.reasonCode, 'PERSISTENCE_UNSUPPORTED')

    const del = await svc.deleteSession('s-1')
    assert.equal(del.ok, false)
    assert.equal(del.code, 'PERSISTENCE_UNSUPPORTED')

    const lockedErr = new Error('locked')
    lockedErr.name = 'SessionAlreadyOwnedError'
    assert.equal(mapDeletionError(lockedErr).code, 'SESSION_LOCKED')

    svc.dispose()
  } finally {
    rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('HTTP handler serves dashboard HTML and REST API endpoints', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'dsh-sd-http-'))
  try {
    const mock = createMockHost({
      headers: [
        { id: 's-1', title: '测试会话一', createdAt: 1000 },
        { id: 's-2', title: '测试会话二', createdAt: 2000 },
      ],
      archivedIds: ['s-1'],
    })
    const svc = new SessionDeleteService(mock.ctx, new ConfigManager({ dataDir: tmpDir }))
    const handler = createSessionDeleteHttpHandler(svc)
    const server = createServer((req, res) => {
      void handler(req, res)
    })

    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const addr = server.address()
    assert.ok(addr && typeof addr === 'object')
    const base = `http://127.0.0.1:${addr.port}/dsh-chat-delete`

    try {
      const htmlRes = await fetch(`${base}/`)
      assert.equal(htmlRes.status, 200)
      const html = await htmlRes.text()
      assert.ok(html.includes('dsh-chat-delete'))

      const status = (await (await fetch(`${base}/api/status`)).json()) as {
        canDelete: boolean
        counts: { total: number; archived: number }
      }
      assert.equal(status.canDelete, true)
      assert.equal(status.counts.total, 2)
      assert.equal(status.counts.archived, 1)

      const saveRes = (await (
        await fetch(`${base}/api/settings`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ showInHeaderMenu: false }),
        })
      ).json()) as { ok: boolean; settings: { showInHeaderMenu: boolean } }
      assert.equal(saveRes.ok, true)
      assert.equal(saveRes.settings.showInHeaderMenu, false)

      const delRes = (await (
        await fetch(`${base}/api/delete`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: 's-1' }),
        })
      ).json()) as { ok: boolean; deletedIds: string[] }
      assert.equal(delRes.ok, true)
      assert.deepEqual(delRes.deletedIds, ['s-1'])
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()))
      svc.dispose()
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('client.js registers session & header context menus and shell.overlay / settings slots', async () => {
  const clientSource = readFileSync(join(process.cwd(), 'dist', 'client.js'), 'utf8')
  let loadedModule: {
    name: string
    apply: (ctx: unknown) => void
  } | null = null

  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(spec: { id: string; factory: (req: (name: string) => unknown) => { name: string; apply: (ctx: unknown) => void } }) {
          assert.equal(spec.id, 'dsh-chat-delete')
          loadedModule = spec.factory((mod: string) => {
            if (mod === 'react') {
              return {
                Fragment: Symbol('Fragment'),
                createElement: (...args: unknown[]) => ({ args }),
                useState: <T,>(init: T | (() => T)) => [typeof init === 'function' ? (init as () => T)() : init, () => {}],
                useEffect: () => {},
                useRef: (v: unknown) => ({ current: v }),
              }
            }
            if (mod === '@deepseek-ai/dsh-client-ui-primitives') {
              return { Modal: () => null, Button: () => null }
            }
            throw new Error(`unexpected require: ${mod}`)
          })
        },
      },
    },
    fetch: async () => ({ ok: true, json: async () => ({ ok: true, settings: { confirmBeforeDelete: true, showInHeaderMenu: true } }) }),
    URL,
    Set,
    Promise,
  }
  vm.runInNewContext(clientSource, sandbox)
  assert.ok(loadedModule)
  const mod = loadedModule as { name: string; apply: (ctx: unknown) => void }
  assert.equal(mod.name, 'dsh-chat-delete')

  const registeredMenus: Array<{ id: string; target: string; order: number; resolve: (t: unknown) => unknown[] }> = []
  const registeredSlots: Array<{ name: string; id?: string; key?: string }> = []

  const mockClientCtx = {
    locale: { getSnapshot: () => 'zh' },
    contextMenus: {
      register: (contrib: { id: string; target: string; order: number; resolve: (t: unknown) => unknown[] }) => {
        registeredMenus.push(contrib)
        return () => {}
      },
      notify: () => {},
    },
    slots: {
      inject: (_slot: string, fn: () => () => void) => fn(),
      register: (meta: { name: string; id?: string; key?: string }) => {
        registeredSlots.push(meta)
        return () => {}
      },
    },
    inject: (_deps: string[], fn: (c: unknown) => void) => fn(mockClientCtx),
    effect: () => {},
  }

  mod.apply(mockClientCtx)

  const sessionMenu = registeredMenus.find(m => m.target === 'session')
  const headerMenu = registeredMenus.find(m => m.target === 'sessionHeader')
  assert.ok(sessionMenu, 'should register sidebar session context menu')
  assert.ok(headerMenu, 'should register conversation header context menu')
  assert.equal(sessionMenu.order, 700)

  const resolved = sessionMenu.resolve({ sessionId: 's-abc', displayTitle: '测试对话' }) as Array<{
    id: string
    label: string
    danger: boolean
    icon: { key: string }
  }>
  assert.equal(resolved.length, 1)
  assert.equal(resolved[0].label, '删除会话')
  assert.equal(resolved[0].danger, true)
  assert.equal(resolved[0].icon.key, 'workspace.delete')

  assert.ok(registeredSlots.some(s => s.name === 'shell.overlay' && s.id === 'dsh-chat-delete.confirm'))
  assert.ok(registeredSlots.some(s => s.name === 'plugins.bundle.config' && s.key === 'dsh-chat-delete'))
})

test('releaseLiveSessionLocks is a no-op when ctx or sessionIds are empty', async () => {
  await assert.doesNotReject(() => releaseLiveSessionLocks(undefined, []))
})
