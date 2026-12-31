import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { SessionDeleteSettings } from './types.js'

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
    try {
      const dir = join(this.configPath, '..')
      mkdirSync(dir, { recursive: true })
      const tmp = `${this.configPath}.tmp-${process.pid}-${Date.now()}`
      writeFileSync(tmp, JSON.stringify(this.settings, null, 2) + '\n', 'utf8')
      renameSync(tmp, this.configPath)
    } catch {
      // Fail-open: never crash host if disk write fails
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
