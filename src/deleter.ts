import type { Context } from '@deepseek-ai/cordis'
import type { ConfigManager } from './config.js'
import type {
  BatchDeleteResult,
  DeleteSessionResult,
  DeleteStatusSnapshot,
  DshAgentsServiceLike,
  DshSessionPersistenceLike,
  DshSessionProjectionsLike,
  DshSessionQueryLike,
  DshSessionsServiceLike,
  DshWorkspaceRegistryLike,
  SessionActivityEntry,
  SessionDeleteApi,
  SessionDeleteSettings,
  SessionHeaderLike,
  SessionInspectResult,
  SessionLike,
  SessionListItem,
} from './types.js'

const EFFECT_SYMBOL = Symbol.for('cordis.effect')
export const PLUGIN_NAME = 'dsh-chat-delete'
export const PLUGIN_VERSION = '0.1.1'

function getService<T>(ctx: Context | undefined, key: string): T | undefined {
  if (!ctx) return undefined
  try {
    const getter = (ctx as unknown as { get?: (k: string) => unknown }).get
    if (typeof getter === 'function') {
      const val = getter.call(ctx, key)
      if (val !== undefined) return val as T
    }
    const direct = (ctx as unknown as Record<string, unknown>)[key]
    return direct as T | undefined
  } catch {
    return undefined
  }
}

/**
 * Collect the session deletion set matching `@deepseek-ai/dsh-workspace`'s `collectDeletionSet`:
 * root first, then breadth-first `subagent` and `side` descendants.
 */
export function collectDescendantIds(rootId: string, headers: Iterable<SessionHeaderLike>): string[] {
  const children = new Map<string, string[]>()
  for (const header of headers) {
    if (!header || !header.id || !header.parentSession) continue
    if (header.origin !== 'subagent' && header.origin !== 'side') continue
    const list = children.get(header.parentSession)
    if (!list) children.set(header.parentSession, [header.id])
    else if (!list.includes(header.id)) list.push(header.id)
  }
  const collected: string[] = [rootId]
  const seen = new Set<string>(collected)
  for (let i = 0; i < collected.length; i += 1) {
    const current = collected[i]
    for (const child of children.get(current) ?? []) {
      if (seen.has(child)) continue
      seen.add(child)
      collected.push(child)
    }
  }
  return collected.slice(1)
}

interface EffectDisposableLike {
  (): void | Promise<void>
  [EFFECT_SYMBOL]?: { label?: string }
}

interface FiberLike {
  _disposables?: Iterable<EffectDisposableLike>
}

interface RuntimeLike {
  fibers?: Iterable<FiberLike>
}

interface RegistryLike {
  values?(): Iterable<RuntimeLike>
}

/**
 * Safely dispose live Agent/Session lifecycles created by `@deepseek-ai/dsh-agent-loop`
 * so their persistence write handles and kernel file locks are cleanly released before
 * `sessionPersistence.reserveDeletion()` runs.
 */
export async function releaseLiveSessionLocks(ctx: Context | undefined, sessionIds: readonly string[]): Promise<void> {
  if (!ctx || sessionIds.length === 0) return
  const targetLabels = new Set<string>()
  for (const id of sessionIds) {
    targetLabels.add(`agentLoop.lifecycle(${id})`)
    targetLabels.add(`agentLoop.scope(${id})`)
  }

  const matchedDisposables: EffectDisposableLike[] = []
  try {
    const root = (ctx as unknown as { root?: { registry?: RegistryLike }; registry?: RegistryLike }).root ?? ctx
    const registry = (root as { registry?: RegistryLike }).registry
    if (registry && typeof registry.values === 'function') {
      for (const runtime of registry.values()) {
        if (!runtime?.fibers) continue
        for (const fiber of runtime.fibers) {
          const disposables = fiber?._disposables
          if (!disposables) continue
          for (const d of [...disposables]) {
            if (typeof d !== 'function') continue
            const meta = (d as EffectDisposableLike)[EFFECT_SYMBOL]
            if (meta?.label && targetLabels.has(meta.label)) {
              matchedDisposables.push(d)
            }
          }
        }
      }
    }
  } catch {
    // Ignore registry traversal errors and continue with fallback checks
  }

  // Trigger lifecycle effects first (which run teardown -> data.close -> detach)
  matchedDisposables.sort((a, b) => {
    const la = a[EFFECT_SYMBOL]?.label ?? ''
    const lb = b[EFFECT_SYMBOL]?.label ?? ''
    const pa = la.startsWith('agentLoop.lifecycle(') ? 0 : 1
    const pb = lb.startsWith('agentLoop.lifecycle(') ? 0 : 1
    return pa - pb
  })

  for (const dispose of matchedDisposables) {
    try {
      await Promise.resolve(dispose())
    } catch {
      // Continue releasing remaining sessions
    }
  }

  // Fallback: if an agent is still registered with a disposable scope, cancel & dispose it
  const agents = getService<DshAgentsServiceLike>(ctx, 'agents')
  for (const id of sessionIds) {
    try {
      const agent = agents?.get(id)
      if (!agent) continue
      if (agent.status === 'running' && typeof agent.cancel === 'function') {
        agent.cancel({ kind: 'disposed' }, { keepInbox: false })
      }
      if (typeof agent.scope?.dispose === 'function') {
        await Promise.resolve(agent.scope.dispose())
      }
    } catch {
      // ignore
    }
  }

  // Wait briefly for detached sessions to vanish from ctx.sessions
  const sessions = getService<DshSessionsServiceLike>(ctx, 'sessions')
  if (sessions) {
    const deadline = Date.now() + 1500
    while (Date.now() < deadline) {
      const anyLive = sessionIds.some(id => sessions.get(id) !== undefined)
      if (!anyLive) break
      await new Promise(resolve => setTimeout(resolve, 25))
    }
  }
}

export function mapDeletionError(error: unknown): { code: string; message: string } {
  const err = error instanceof Error ? error : undefined
  const name = err?.name ?? ''
  const rawCode =
    error && typeof error === 'object' && 'code' in error && typeof (error as { code?: unknown }).code === 'string'
      ? String((error as { code: string }).code)
      : ''
  const rawMessage = err?.message ?? String(error)

  if (name === 'WorkspaceUnknownSessionError' || rawCode === 'WORKSPACE_UNKNOWN_SESSION') {
    return { code: 'SESSION_NOT_FOUND', message: '会话不存在或已被删除' }
  }
  if (name === 'WorkspaceSessionDeleteOriginError' || rawCode === 'WORKSPACE_SESSION_DELETE_ORIGIN') {
    return { code: 'SUBAGENT_PARENT_ALIVE', message: '不能单独删除主会话仍存在的子 Agent 会话，请删除其主会话' }
  }
  if (
    name === 'WorkspaceSessionDeleteUnsupportedError' ||
    rawCode === 'SESSION_DELETE_UNSUPPORTED' ||
    rawCode === 'WORKSPACE_SESSION_DELETE_UNSUPPORTED'
  ) {
    return { code: 'PERSISTENCE_UNSUPPORTED', message: '当前会话存储后端不支持永久删除' }
  }
  if (name === 'WorkspaceSessionReleaseTimeoutError' || rawCode === 'WORKSPACE_SESSION_RELEASE_TIMEOUT') {
    return { code: 'RELEASE_TIMEOUT', message: '等待活跃会话释放超时，请先停止该会话中的任务后重试' }
  }
  if (name === 'SessionAlreadyOwnedError' || rawCode === 'SESSION_ALREADY_OWNED') {
    return { code: 'SESSION_LOCKED', message: '该会话当前被占用（写锁未释放），请先停止任务或关闭其他窗口后重试' }
  }
  if (name === 'WorkspaceSessionDeleteFailedError' || rawCode === 'WORKSPACE_SESSION_DELETE_FAILED') {
    return { code: 'DELETE_FAILED', message: `永久删除会话失败：${rawMessage}` }
  }
  return { code: rawCode || 'DELETE_ERROR', message: rawMessage || '删除会话时发生未知错误' }
}

function extractTitleFromProjection(values: Record<string, unknown> | undefined): string | undefined {
  if (!values) return undefined
  const titleObj = values.title
  if (typeof titleObj === 'string' && titleObj.trim()) return titleObj.trim()
  if (titleObj && typeof titleObj === 'object' && typeof (titleObj as { title?: unknown }).title === 'string') {
    const t = String((titleObj as { title: string }).title).trim()
    if (t) return t
  }
  return undefined
}

function extractUpdatedAtFromProjection(
  header: SessionHeaderLike,
  values: Record<string, unknown> | undefined,
  live: SessionLike | undefined,
  query: DshSessionQueryLike | undefined,
): number {
  const createdAt = typeof header.createdAt === 'number' ? header.createdAt : 0
  let lastPromptAt = 0
  if (live && typeof query?.getListMetadata === 'function') {
    try {
      const meta = query.getListMetadata(live)
      if (typeof meta?.lastPromptAt === 'number') lastPromptAt = Math.max(lastPromptAt, meta.lastPromptAt)
    } catch {
      // ignore
    }
  }
  const listMeta = values?.sessionListMetadata as { lastPromptAt?: unknown } | undefined
  if (typeof listMeta?.lastPromptAt === 'number') {
    lastPromptAt = Math.max(lastPromptAt, listMeta.lastPromptAt)
  }
  return Math.max(createdAt, lastPromptAt)
}

export class SessionDeleteService implements SessionDeleteApi {
  private _disposed = false
  private readonly activeDeletingRoots = new Set<string>()
  private serialTail: Promise<unknown> = Promise.resolve()
  private stopListenerDispose: (() => void) | undefined

  constructor(
    private readonly ctx: Context,
    private readonly config: ConfigManager,
  ) {
    // Only release live agent locks when OUR deletion operation is running.
    // Normal `archiveSession(..., { stopActivity: true })` also emits `workspace/session-stop`
    // and must keep its default behavior untouched.
    try {
      const off = (
        ctx as unknown as {
          on?: (
            event: string,
            listener: (payload: { sessionIds: readonly string[] }) => void | Promise<void>,
          ) => () => void
        }
      ).on?.('workspace/session-stop', async ({ sessionIds }) => {
        if (this.activeDeletingRoots.size === 0) return
        const isOurDeletion = sessionIds.some(id => this.activeDeletingRoots.has(id))
        if (!isOurDeletion) return
        await releaseLiveSessionLocks(this.ctx, sessionIds)
      })
      if (typeof off === 'function') this.stopListenerDispose = off
    } catch {
      // ignore if ctx.on unavailable in unit test stub
    }
  }

  get disposed(): boolean {
    return this._disposed
  }

  dispose(): void {
    this._disposed = true
    this.activeDeletingRoots.clear()
    try {
      this.stopListenerDispose?.()
    } catch {
      // ignore
    }
    this.stopListenerDispose = undefined
  }

  getSettings(): SessionDeleteSettings {
    return this.config.getSettings()
  }

  updateSettings(patch: Partial<SessionDeleteSettings>): SessionDeleteSettings {
    return this.config.updateSettings(patch)
  }

  private async readAllHeaders(): Promise<Map<string, SessionHeaderLike>> {
    const map = new Map<string, SessionHeaderLike>()
    const persistence = getService<DshSessionPersistenceLike>(this.ctx, 'sessionPersistence')
    const sessions = getService<DshSessionsServiceLike>(this.ctx, 'sessions')
    const query = getService<DshSessionQueryLike>(this.ctx, 'sessionQuery')

    if (query && typeof query.listSessions === 'function') {
      try {
        const records = await query.listSessions()
        for (const rec of records) {
          if (rec?.header?.id) map.set(rec.header.id, rec.header)
        }
      } catch {
        // Fall back to persistence + sessions
      }
    }

    if (map.size === 0 && persistence && typeof persistence.list === 'function') {
      try {
        const stored = await persistence.list()
        for (const item of stored) {
          if (item?.header?.id) map.set(item.header.id, item.header)
        }
      } catch {
        // ignore
      }
    }

    if (sessions && typeof sessions.list === 'function') {
      try {
        for (const s of sessions.list()) {
          if (s?.header?.id) map.set(s.header.id, s.header)
        }
      } catch {
        // ignore
      }
    }
    return map
  }

  private resolveProjectionValues(header: SessionHeaderLike, live?: SessionLike): Record<string, unknown> | undefined {
    const projections = getService<DshSessionProjectionsLike>(this.ctx, 'sessionProjections')
    if (!projections) return undefined
    try {
      const keys = typeof projections.summaryKeys === 'function' ? projections.summaryKeys() : ['title', 'sessionListMetadata']
      if (live !== undefined && typeof projections.getProjections === 'function') {
        const snap = projections.getProjections(live, keys)
        if (snap && !('error' in snap && snap.error) && snap.values) return snap.values
      }
      if (typeof projections.getProjectionsFromCache === 'function') {
        const cached =
          projections.getProjectionsFromCache(header, keys) ??
          projections.getProjectionsFromCache(header, ['title'], { acceptLowerFormatVersion: true })
        if (cached?.values) return cached.values
      }
      if (typeof projections.snapshotWireSummary === 'function') {
        const snap = projections.snapshotWireSummary(header, live)
        if (snap?.values) return snap.values
      }
      if (typeof projections.snapshotCached === 'function') {
        const snap = projections.snapshotCached(header.id)
        if (snap?.values) return snap.values
      }
    } catch {
      // ignore
    }
    return undefined
  }

  private resolveTitle(header: SessionHeaderLike, values?: Record<string, unknown>): string {
    const projected = extractTitleFromProjection(values)
    if (projected) return projected
    if (typeof header.title === 'string' && header.title.trim()) return header.title.trim()
    return header.id
  }

  private buildWorkspaceLookup(): Map<string, { workspaceId: string; workspaceTitle: string }> {
    const lookup = new Map<string, { workspaceId: string; workspaceTitle: string }>()
    const registry = getService<DshWorkspaceRegistryLike>(this.ctx, 'workspaceRegistry')
    if (!registry || typeof registry.list !== 'function') return lookup
    try {
      for (const ws of registry.list()) {
        const title = ws.title?.trim() || ws.id
        for (const sid of ws.sessionIds ?? []) {
          if (!lookup.has(sid)) {
            lookup.set(sid, { workspaceId: ws.id, workspaceTitle: title })
          }
        }
      }
    } catch {
      // ignore
    }
    return lookup
  }

  private async queryActivity(sessionId: string): Promise<SessionActivityEntry[]> {
    try {
      const waterfall = (
        this.ctx as unknown as {
          waterfall?: (
            event: string,
            payload: { sessionId: string },
            fallback: () => Promise<SessionActivityEntry[]>,
          ) => Promise<SessionActivityEntry[]>
        }
      ).waterfall
      if (typeof waterfall === 'function') {
        const result = await waterfall.call(this.ctx, 'workspace/session-activity', { sessionId }, async () => [])
        if (Array.isArray(result)) return result
      }
    } catch {
      // ignore
    }
    const agents = getService<DshAgentsServiceLike>(this.ctx, 'agents')
    if (agents?.get(sessionId)?.status === 'running') {
      return [{ kind: 'turn' }]
    }
    return []
  }

  async getStatus(): Promise<DeleteStatusSnapshot> {
    const persistence = getService<DshSessionPersistenceLike>(this.ctx, 'sessionPersistence')
    const canDelete = Boolean(persistence?.capabilities?.()?.delete)
    const persistenceKind = String(persistence?.kind ?? 'unknown')
    const items = await this.listSessions()
    let archived = 0
    let pinned = 0
    let live = 0
    for (const item of items) {
      if (item.archived) archived += 1
      if (item.pinned) pinned += 1
      if (item.live) live += 1
    }
    return {
      pluginName: PLUGIN_NAME,
      version: PLUGIN_VERSION,
      canDelete,
      persistenceKind,
      settings: this.getSettings(),
      counts: {
        total: items.length,
        active: items.length - archived,
        archived,
        pinned,
        live,
      },
    }
  }

  async listSessions(): Promise<SessionListItem[]> {
    const headersMap = await this.readAllHeaders()
    const headers = [...headersMap.values()]
    const registry = getService<DshWorkspaceRegistryLike>(this.ctx, 'workspaceRegistry')
    const sessions = getService<DshSessionsServiceLike>(this.ctx, 'sessions')
    const agents = getService<DshAgentsServiceLike>(this.ctx, 'agents')
    const query = getService<DshSessionQueryLike>(this.ctx, 'sessionQuery')
    const archivedSet = new Set<string>(registry?.archivedSessionIds ?? [])
    const pinnedSet = new Set<string>(registry?.pinnedSessionIds ?? [])
    const wsLookup = this.buildWorkspaceLookup()

    const items: SessionListItem[] = []
    for (const header of headers) {
      // Subagent & side-conversation children are deleted with their root session, not shown as top-level rows
      if (header.origin === 'subagent' || header.origin === 'side') continue
      const live = sessions?.get(header.id)
      const values = this.resolveProjectionValues(header, live)
      const title = this.resolveTitle(header, values)
      const createdAt = typeof header.createdAt === 'number' ? header.createdAt : 0
      const updatedAt = extractUpdatedAtFromProjection(header, values, live, query)
      const ws = wsLookup.get(header.id)
      const descendants = collectDescendantIds(header.id, headers)

      items.push({
        sessionId: header.id,
        title,
        ...(header.origin ? { origin: header.origin } : {}),
        ...(header.cwd ? { cwd: header.cwd } : {}),
        createdAt,
        updatedAt,
        archived: archivedSet.has(header.id),
        pinned: pinnedSet.has(header.id),
        live: live !== undefined,
        running: agents?.get(header.id)?.status === 'running',
        ...(ws ? { workspaceId: ws.workspaceId, workspaceTitle: ws.workspaceTitle } : {}),
        descendantCount: descendants.length,
      })
    }

    items.sort((a, b) => {
      if (a.archived !== b.archived) return a.archived ? 1 : -1
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
      return b.updatedAt - a.updatedAt
    })
    return items
  }

  async inspectSession(sessionId: string): Promise<SessionInspectResult> {
    const id = String(sessionId ?? '').trim()
    const persistence = getService<DshSessionPersistenceLike>(this.ctx, 'sessionPersistence')
    const registry = getService<DshWorkspaceRegistryLike>(this.ctx, 'workspaceRegistry')
    const sessions = getService<DshSessionsServiceLike>(this.ctx, 'sessions')
    const agents = getService<DshAgentsServiceLike>(this.ctx, 'agents')
    const query = getService<DshSessionQueryLike>(this.ctx, 'sessionQuery')

    const persistenceSupportsDelete = Boolean(persistence?.capabilities?.()?.delete)
    const persistenceKind = String(persistence?.kind ?? 'unknown')

    if (!id) {
      return {
        ok: false,
        sessionId: id,
        exists: false,
        canDelete: false,
        reasonCode: 'INVALID_SESSION_ID',
        reasonMessage: '无效的 Session ID',
        title: '',
        archived: false,
        pinned: false,
        live: false,
        running: false,
        descendantIds: [],
        descendantCount: 0,
        activity: [],
        hasActivity: false,
        persistenceKind,
        persistenceSupportsDelete,
      }
    }

    const live = sessions?.get(id)
    const stored = await persistence?.stat?.(id).catch(() => undefined)
    const header = live?.header ?? stored?.header
    if (!header) {
      return {
        ok: true,
        sessionId: id,
        exists: false,
        canDelete: false,
        reasonCode: 'SESSION_NOT_FOUND',
        reasonMessage: '会话不存在或已被删除',
        title: id,
        archived: false,
        pinned: false,
        live: false,
        running: false,
        descendantIds: [],
        descendantCount: 0,
        activity: [],
        hasActivity: false,
        persistenceKind,
        persistenceSupportsDelete,
      }
    }

    const headersMap = await this.readAllHeaders()
    headersMap.set(header.id, header)
    const descendantIds = collectDescendantIds(id, headersMap.values())
    const activity = await this.queryActivity(id)
    const values = this.resolveProjectionValues(header, live)
    const title = this.resolveTitle(header, values)
    const updatedAt = extractUpdatedAtFromProjection(header, values, live, query)
    const ws = this.buildWorkspaceLookup().get(id)

    let canDelete = true
    let reasonCode: string | undefined
    let reasonMessage: string | undefined

    if (!registry || typeof registry.deleteSession !== 'function') {
      canDelete = false
      reasonCode = 'WORKSPACE_REGISTRY_UNAVAILABLE'
      reasonMessage = '当前 DSH 版本未提供 workspaceRegistry.deleteSession 服务'
    } else if (!persistenceSupportsDelete) {
      canDelete = false
      reasonCode = 'PERSISTENCE_UNSUPPORTED'
      reasonMessage = `当前存储后端（${persistenceKind}）不支持永久删除会话`
    } else if (header.origin === 'subagent' && header.parentSession && headersMap.has(header.parentSession)) {
      canDelete = false
      reasonCode = 'SUBAGENT_PARENT_ALIVE'
      reasonMessage = '不能单独删除主会话仍存在的子 Agent 会话，请删除其主会话'
    } else if (activity.length > 0 && !this.getSettings().allowDeletingActive) {
      canDelete = false
      reasonCode = 'SESSION_ACTIVE'
      reasonMessage = '该会话正在运行任务，当前插件设置禁止直接删除活跃会话'
    }

    return {
      ok: true,
      sessionId: id,
      exists: true,
      canDelete,
      ...(reasonCode ? { reasonCode } : {}),
      ...(reasonMessage ? { reasonMessage } : {}),
      title,
      ...(header.origin ? { origin: header.origin } : {}),
      ...(header.cwd ? { cwd: header.cwd } : {}),
      ...(typeof header.createdAt === 'number' ? { createdAt: header.createdAt } : {}),
      updatedAt,
      archived: Boolean(registry?.archivedSessionIds?.includes(id)),
      pinned: Boolean(registry?.pinnedSessionIds?.includes(id)),
      live: live !== undefined,
      running: agents?.get(id)?.status === 'running',
      ...(ws ? { workspaceId: ws.workspaceId, workspaceTitle: ws.workspaceTitle } : {}),
      descendantIds,
      descendantCount: descendantIds.length,
      activity,
      hasActivity: activity.length > 0,
      persistenceKind,
      persistenceSupportsDelete,
    }
  }

  deleteSession(sessionId: string): Promise<DeleteSessionResult> {
    const task = this.serialTail.then(() => this.deleteSessionInternal(sessionId))
    this.serialTail = task.then(
      () => undefined,
      () => undefined,
    )
    return task
  }

  private async deleteSessionInternal(rawId: string): Promise<DeleteSessionResult> {
    const sessionId = String(rawId ?? '').trim()
    if (!sessionId) {
      return { ok: false, sessionId, deletedIds: [], count: 0, code: 'INVALID_SESSION_ID', message: '无效的 Session ID' }
    }

    const registry = getService<DshWorkspaceRegistryLike>(this.ctx, 'workspaceRegistry')
    if (!registry || typeof registry.deleteSession !== 'function') {
      return {
        ok: false,
        sessionId,
        deletedIds: [],
        count: 0,
        code: 'WORKSPACE_REGISTRY_UNAVAILABLE',
        message: '当前 DSH 环境未挂载 workspaceRegistry.deleteSession 服务',
      }
    }

    if (!this.getSettings().allowDeletingActive) {
      const activity = await this.queryActivity(sessionId)
      if (activity.length > 0) {
        return {
          ok: false,
          sessionId,
          deletedIds: [],
          count: 0,
          code: 'SESSION_ACTIVE',
          message: '该会话正在运行任务，请在插件设置中开启「允许删除活跃会话」或先停止任务',
        }
      }
    }

    this.activeDeletingRoots.add(sessionId)
    try {
      const deletedIds = [...(await registry.deleteSession(sessionId))]

      // Notify api-session-controller clients for every deleted session (including cold sessions
      // that did not emit `session/disposed` because they were never opened in memory).
      for (const id of deletedIds) {
        try {
          ;(this.ctx as unknown as { emit?: (event: string, ...args: unknown[]) => void }).emit?.(
            'api-session/removed',
            id,
          )
        } catch {
          // ignore
        }
      }

      return {
        ok: true,
        sessionId,
        deletedIds,
        count: deletedIds.length,
      }
    } catch (error: unknown) {
      const mapped = mapDeletionError(error)
      return {
        ok: false,
        sessionId,
        deletedIds: [],
        count: 0,
        code: mapped.code,
        message: mapped.message,
      }
    } finally {
      this.activeDeletingRoots.delete(sessionId)
    }
  }

  async deleteBatch(sessionIds: readonly string[]): Promise<BatchDeleteResult> {
    const unique = [...new Set(sessionIds.map(s => String(s ?? '').trim()).filter(Boolean))]
    const alreadyDeleted = new Set<string>()
    const results: DeleteSessionResult[] = []
    const deletedIds: string[] = []
    let succeededCount = 0
    let failedCount = 0

    for (const id of unique) {
      if (alreadyDeleted.has(id)) continue
      const res = await this.deleteSession(id)
      results.push(res)
      if (res.ok) {
        succeededCount += 1
        for (const removed of res.deletedIds) {
          if (!alreadyDeleted.has(removed)) {
            alreadyDeleted.add(removed)
            deletedIds.push(removed)
          }
        }
      } else {
        failedCount += 1
      }
    }

    return {
      ok: failedCount === 0,
      requestedCount: unique.length,
      succeededCount,
      failedCount,
      deletedIds,
      results,
    }
  }

  async deleteAllArchived(): Promise<BatchDeleteResult> {
    const registry = getService<DshWorkspaceRegistryLike>(this.ctx, 'workspaceRegistry')
    const archived = [...(registry?.archivedSessionIds ?? [])]
    return this.deleteBatch(archived)
  }
}
