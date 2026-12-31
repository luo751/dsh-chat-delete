import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { SessionDeleteSettings } from './types.js'

const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EBUSY', 'EACCES'])
const MAX_RENAME_RETRIES = 3

function sleepSync(ms: number): void {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
  } catch {
    const end = Date.now() + ms
    while (Date.now() < end) {
      // Fallback short spin if SharedArrayBuffer is unavailable
    }
  }
}

export function resolveDshHome(): string {
  const fromEnv = process.env.DSH_HOME?.trim()
  if (fromEnv) return fromEnv
  return join(homedir(), '.dsh')
}

export function resolveDefaultDataDir(dshHome?: string): string {
  return join(dshHome ?? resolveDshHome(), 'data', 'chat-delete')
}

export function createDefaultSettings(): SessionDeleteSettings {
  return {
    confirmBeforeDelete: true,
    showInHeaderMenu: true,
    allowDeletingActive: true,
  }
}

function normalizeSettings(raw: unknown, base: SessionDeleteSettings): SessionDeleteSettings {
  if (!raw || typeof raw !== 'object') return { ...base }
  const obj = raw as Record<string, unknown>
  return {
    confirmBeforeDelete:
      typeof obj.confirmBeforeDelete === 'boolean' ? obj.confirmBeforeDelete : base.confirmBeforeDelete,
    showInHeaderMenu: typeof obj.showInHeaderMenu === 'boolean' ? obj.showInHeaderMenu : base.showInHeaderMenu,
    allowDeletingActive:
      typeof obj.allowDeletingActive === 'boolean' ? obj.allowDeletingActive : base.allowDeletingActive,
  }
}

export class ConfigManager {
  private readonly configPath: string
  private settings: SessionDeleteSettings

  constructor(options?: { dataDir?: string; initial?: Partial<SessionDeleteSettings> }) {
    const dir = options?.dataDir ?? resolveDefaultDataDir()
    this.configPath = join(dir, 'config.json')
    const defaults = normalizeSettings(options?.initial, createDefaultSettings())
    this.settings = this.loadFromDisk(defaults)
  }

  private loadFromDisk(fallback: SessionDeleteSettings): SessionDeleteSettings {
    try {
      if (!existsSync(this.configPath)) return { ...fallback }
      const raw = JSON.parse(readFileSync(this.configPath, 'utf8'))
      return normalizeSettings(raw, fallback)
    } catch {
      return { ...fallback }
    }
  }

  private saveToDisk(): void {
    const dir = dirname(this.configPath)
    const tmp = `${this.configPath}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`
    try {
      mkdirSync(dir, { recursive: true })
      writeFileSync(tmp, JSON.stringify(this.settings, null, 2) + '\n', 'utf8')
      for (let attempt = 0; attempt <= MAX_RENAME_RETRIES; attempt += 1) {
        try {
          renameSync(tmp, this.configPath)
          return
        } catch (error: unknown) {
          const code =
            error && typeof error === 'object' && 'code' in error && typeof (error as { code?: unknown }).code === 'string'
              ? (error as { code: string }).code
              : ''
          if (!RETRYABLE_RENAME_CODES.has(code) || attempt === MAX_RENAME_RETRIES) {
            throw error
          }
          sleepSync(15 * (attempt + 1))
        }
      }
    } catch {
      // Fail-open: never crash host if disk write fails, and remove any leftover temp file
      try {
        rmSync(tmp, { force: true })
      } catch {
        // ignore cleanup failure
      }
    }
  }

  getSettings(): SessionDeleteSettings {
    return { ...this.settings }
  }

  updateSettings(patch: Partial<SessionDeleteSettings>): SessionDeleteSettings {
    this.settings = normalizeSettings(patch, this.settings)
    this.saveToDisk()
    return this.getSettings()
  }
}
