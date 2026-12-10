import type { Chud, Counts } from './types'

/** Site root for this build. Vite sets this to `/Chud-box/` so GitHub Pages project URLs resolve. */
export function publicUrl(path: string): string {
  const base = import.meta.env.BASE_URL
  return `${base}${path.replace(/^\//, '')}`
}

export function assetUrl(path: string): string {
  if (!path) return path
  if (/^(https?:|data:|blob:)/.test(path)) return path
  if (path.startsWith('/')) return publicUrl(path)
  return publicUrl(`chud/${path.replace(/^\.\//, '')}`)
}

export function parseManifest(data: unknown): Chud[] {
  const list = extractList(data)
  if (!list) {
    throw new Error('manifest.json needs a chud list')
  }

  return list.map((raw, index) => {
    if (!raw || typeof raw !== 'object') {
      throw new Error(`chud #${index + 1} is not an object`)
    }
    const record = raw as Record<string, unknown>
    const id = stringField(record.id) || `chud-${index + 1}`
    const name = stringField(record.name) || id
    const tier = stringField(record.tier) || 'base'
    const video = stringField(record.video)
    const videoWeb = stringField(record.video_web) || stringField(record.videoWeb) || video
    const thumbnail = stringField(record.thumbnail)
    const duration = Number(record.duration ?? 0)
    if (!videoWeb) throw new Error(`${name} is missing video_web`)
    if (!thumbnail) throw new Error(`${name} is missing a thumbnail`)
    return {
      id,
      name,
      tier,
      video,
      videoWeb,
      thumbnail,
      duration: Number.isFinite(duration) ? duration : 0,
    }
  })
}

/** Share of boxes that hold a premium chud. Within a tier, every chud is equally likely. */
export const PREMIUM_CHANCE = 0.15

export function isPremium(chud: Chud): boolean {
  return chud.tier === 'premium'
}

export function rollChud(chuds: Chud[], rng: () => number = Math.random): Chud {
  if (chuds.length === 0) {
    throw new Error('the box is empty')
  }
  const premium = chuds.filter(isPremium)
  const base = chuds.filter((chud) => !isPremium(chud))
  const pool = premium.length > 0 && (base.length === 0 || rng() < PREMIUM_CHANCE) ? premium : base
  const index = Math.min(pool.length - 1, Math.floor(rng() * pool.length))
  return pool[index]!
}

/** "1 in 7" style odds for the home screen. */
export function premiumOdds(): string {
  return `1 in ${Math.round(1 / PREMIUM_CHANCE)}`
}

export function applyPull(counts: Counts, id: string): { counts: Counts; count: number; isNew: boolean } {
  const previous = counts[id] ?? 0
  const count = previous + 1
  return {
    counts: { ...counts, [id]: count },
    count,
    isNew: previous === 0,
  }
}

export function ownedCount(chuds: Chud[], counts: Counts): number {
  return chuds.filter((chud) => (counts[chud.id] ?? 0) > 0).length
}

function extractList(data: unknown): unknown[] | null {
  if (Array.isArray(data)) return data
  if (!data || typeof data !== 'object') return null
  const record = data as Record<string, unknown>
  for (const key of ['chuds', 'items', 'characters']) {
    if (Array.isArray(record[key])) return record[key]
  }
  return null
}

function stringField(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}
