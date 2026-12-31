import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import { ConfigManager } from './config.js'
import { PLUGIN_NAME, SessionDeleteService } from './deleter.js'
import type {
  DshConnectionService,
  DshWebServerService,
  SessionDeleteSettings,
} from './types.js'
import { createSessionDeleteHttpHandler } from './webui.js'

export const name = PLUGIN_NAME
export { ConfigManager, createDefaultSettings, resolveDefaultDataDir, resolveDshHome } from './config.js'
export {
  collectDescendantIds,
  mapDeletionError,
  PLUGIN_NAME,
  PLUGIN_VERSION,
  releaseLiveSessionLocks,
  SessionDeleteService,
} from './deleter.js'
export {
  createSessionDeleteHttpHandler,
  normalizePluginRoutePath,
  renderSettingsDashboardHtml,
} from './webui.js'
export type * from './types.js'

export function apply(
  ctx: Context,
  rawConfig?: Partial<SessionDeleteSettings> & { dataDir?: string },
): void {
  const { dataDir, ...initial } = rawConfig ?? {}
  const config = new ConfigManager({ dataDir, initial })
  const service = new SessionDeleteService(ctx, config)
  const httpHandler = createSessionDeleteHttpHandler(service)

  // 1. Expose Cordis service `ctx.sessionDelete`
  try {
    const provide = (ctx as unknown as { provide?: (key: string, val: unknown) => void }).provide
    if (typeof provide === 'function') {
      provide.call(ctx, 'sessionDelete', service)
    }
  } catch {
    // ignore
  }

  // 2. Mount HTTP API & embedded Settings dashboard on `/dsh-chat-delete`
  try {
    ctx.inject(['webServer'], (subCtx) => {
      try {
        const getConn = (): DshConnectionService | undefined => {
          try {
            const getter = (subCtx as unknown as { get?: (k: string) => unknown }).get
            return typeof getter === 'function'
              ? (getter.call(subCtx, 'connection') as DshConnectionService | undefined)
              : undefined
          } catch {
            return undefined
          }
        }

        const checkRejected = (req: IncomingMessage, res: ServerResponse): boolean => {
          try {
            const conn = getConn()
            if (!conn || typeof conn.requestRejection !== 'function') return false
            const code = conn.requestRejection(req)
            if (!code) return false
            res.statusCode = code
            res.end()
            return true
          } catch {
            return false
          }
        }

        const conn = getConn()
        const platformAuth = Boolean(
          conn && typeof conn.requestRejection !== 'function' && typeof conn.admit === 'function',
        )

        const webServer = (subCtx as unknown as { webServer?: DshWebServerService }).webServer
        if (!webServer || typeof webServer.register !== 'function') return

        const offPrefix = webServer.register({
          kind: 'prefix',
          path: '/dsh-chat-delete',
          ...(platformAuth ? { auth: 'required' as const } : {}),
          handler: (req, res) => {
            if (checkRejected(req, res)) return
            void httpHandler(req, res)
          },
        })

        subCtx.effect(() => () => {
          try {
            offPrefix()
          } catch {
            // ignore
          }
        })
      } catch {
        // Never break host startup
      }
    })
  } catch {
    // ignore
  }

  // 3. Clean teardown on plugin unload
  ctx.effect(() => () => {
    service.dispose()
  })
}

export default { name, apply }
