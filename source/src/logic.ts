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

/** Share of boxes that hold a rare chud. Within a tier, every chud is equally likely. */
export const PREMIUM_CHANCE = 0.15

/**
 * The box's promise: after this many repeats in a row, the next box holds a chud the player
 * doesn't have yet. Without it, a full set of 25 takes about 172 boxes on average and the
 * last few chuds can take dozens each. With 4 it takes about 62, and never more than 5 boxes
 * pass without a new chud. Raise the number for a longer game, lower it for a shorter one.
 */
export const REPEAT_LIMIT = 4

/** The files call the rare tier "premium". Players see the word "rare". */
export function isPremium(chud: Chud): boolean {
  return chud.tier === 'premium'
}

/**
 * Picks the chud for the next box. `counts` and `repeatStreak` are what make the promise above
 * work: once the streak reaches the limit, the pick comes from the chuds still missing, with
 * the usual odds between common and rare.
 */
export function rollChud(
  chuds: Chud[],
  rng: () => number = Math.random,
  counts: Counts = {},
  repeatStreak = 0,
): Chud {
  if (chuds.length === 0) {
    throw new Error('the box is empty')
  }
  if (repeatStreak >= REPEAT_LIMIT) {
    const missing = chuds.filter((chud) => (counts[chud.id] ?? 0) === 0)
    if (missing.length > 0) return pick(missing, rng)
  }
  return pick(chuds, rng)
}

function pick(chuds: Chud[], rng: () => number): Chud {
  const premium = chuds.filter(isPremium)
  const base = chuds.filter((chud) => !isPremium(chud))
  const pool = premium.length > 0 && (base.length === 0 || rng() < PREMIUM_CHANCE) ? premium : base
  const index = Math.min(pool.length - 1, Math.floor(rng() * pool.length))
  return pool[index]!
}

/** The repeat streak after a pull: a new chud clears it, a repeat adds one. */
export function nextStreak(streak: number, isNew: boolean): number {
  return isNew ? 0 : Math.min(REPEAT_LIMIT, streak + 1)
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
