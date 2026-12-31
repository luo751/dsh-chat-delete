import type { IncomingMessage, ServerResponse } from 'node:http'

export interface SessionDeleteSettings {
  /** Require confirmation modal before permanently deleting a session. */
  confirmBeforeDelete: boolean
  /** Also show "Delete Session" in the active conversation header menu. */
  showInHeaderMenu: boolean
  /** Allow stopping and deleting sessions with active running turns/jobs/subagents. */
  allowDeletingActive: boolean
}

export interface SessionActivityEntry {
  kind: string
  items?: ReadonlyArray<{ id: string; label?: string }>
}

export interface SessionHeaderLike {
  id: string
  cwd?: string
  origin?: string
  parentSession?: string
  createdAt?: number
  title?: string
}

export interface SessionLike {
  id: string
  header: SessionHeaderLike
}

export interface AgentLike {
  id: string
  status?: string
  session?: SessionLike
  cancel?(cause: { kind: string }, options?: { keepInbox?: boolean }): void
  scope?: {
    dispose?(): void | Promise<void>
  }
}

export interface WorkspaceEntityLike {
  id: string
  title?: string
  sessionIds: readonly string[]
}

export interface DshWorkspaceRegistryLike {
  archivedSessionIds: readonly string[]
  pinnedSessionIds: readonly string[]
  list(): readonly WorkspaceEntityLike[]
  deleteSession(sessionId: string): Promise<readonly string[]>
  archiveSession?(sessionId: string, options?: { stopActivity?: boolean }): Promise<void>
}

export interface DshSessionPersistenceLike {
  kind?: string
  root?: string
  capabilities(): { readonly delete: boolean }
  stat(sessionId: string): Promise<{ header: SessionHeaderLike } | undefined>
  list(): Promise<readonly { header: SessionHeaderLike }[]>
}

export interface DshSessionsServiceLike {
  get(sessionId: string): SessionLike | undefined
  list(): readonly SessionLike[]
}

export interface DshAgentsServiceLike {
  get(sessionId: string): AgentLike | undefined
  list(): readonly AgentLike[]
}

export interface DshSessionProjectionsLike {
  summaryKeys?(): ReadonlySet<string> | readonly string[]
  getProjections?(
    subject: SessionLike,
    keys?: ReadonlySet<string> | readonly string[],
  ): { values?: Record<string, unknown>; error?: unknown } | undefined
  getProjectionsFromCache?(
    header: SessionHeaderLike,
    keys?: ReadonlySet<string> | readonly string[],
    options?: { readonly acceptLowerFormatVersion?: boolean },
  ): { values?: Record<string, unknown> } | undefined
  snapshotWireSummary?(header: SessionHeaderLike, live?: SessionLike): {
    values?: Record<string, unknown>
  } | undefined
  snapshotCached?(sessionId: string): {
    values?: Record<string, unknown>
  } | undefined
}

export interface DshSessionQueryLike {
  listSessions?(): Promise<readonly { header: SessionHeaderLike }[]>
  getListMetadata?(session: SessionLike): { blank?: boolean; lastPromptAt?: number } | undefined
}

export interface DshWebServerService {
  register(route: {
    kind: 'prefix' | 'exact'
    path: string
    auth?: 'required' | 'optional' | 'none'
    handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
  }): () => void
}

export interface DshConnectionService {
  requestRejection?(req: IncomingMessage): number | undefined
  admit?(req: IncomingMessage): unknown
}

export interface SessionInspectResult {
  ok: boolean
  sessionId: string
  exists: boolean
  canDelete: boolean
  reasonCode?: string
  reasonMessage?: string
  title: string
  origin?: string
  cwd?: string
  createdAt?: number
  updatedAt?: number
  archived: boolean
  pinned: boolean
  live: boolean
  running: boolean
  workspaceId?: string
  workspaceTitle?: string
  descendantIds: string[]
  descendantCount: number
  activity: SessionActivityEntry[]
  hasActivity: boolean
  persistenceKind: string
  persistenceSupportsDelete: boolean
}

export interface SessionListItem {
  sessionId: string
  title: string
  origin?: string
  cwd?: string
  createdAt: number
  updatedAt: number
  archived: boolean
  pinned: boolean
  live: boolean
  running: boolean
  workspaceId?: string
  workspaceTitle?: string
  descendantCount: number
}

export interface DeleteSessionResult {
  ok: boolean
  sessionId: string
  deletedIds: string[]
  count: number
  code?: string
  message?: string
}

export interface BatchDeleteResult {
  ok: boolean
  requestedCount: number
  succeededCount: number
  failedCount: number
  deletedIds: string[]
  results: DeleteSessionResult[]
}

export interface DeleteStatusSnapshot {
  pluginName: string
  version: string
  canDelete: boolean
  persistenceKind: string
  settings: SessionDeleteSettings
  counts: {
    total: number
    active: number
    archived: number
    pinned: number
    live: number
  }
}

export interface SessionDeleteApi {
  readonly disposed: boolean
  getSettings(): SessionDeleteSettings
  updateSettings(patch: Partial<SessionDeleteSettings>): SessionDeleteSettings
  getStatus(): Promise<DeleteStatusSnapshot>
  listSessions(): Promise<SessionListItem[]>
  inspectSession(sessionId: string): Promise<SessionInspectResult>
  deleteSession(sessionId: string): Promise<DeleteSessionResult>
  deleteBatch(sessionIds: readonly string[]): Promise<BatchDeleteResult>
  deleteAllArchived(): Promise<BatchDeleteResult>
}
