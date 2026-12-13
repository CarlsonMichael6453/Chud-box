import type { Counts, SaveData } from './types'

export const SAVE_KEY = 'chud-box-v1'

export function loadSave(): SaveData {
  try {
    const raw = localStorage.getItem(SAVE_KEY)
    if (!raw) return { counts: {}, muted: false, streak: 0 }
    const data = JSON.parse(raw) as Partial<SaveData>
    const counts: Counts = {}
    if (data.counts && typeof data.counts === 'object') {
      for (const [id, value] of Object.entries(data.counts)) {
        const count = Number(value)
        if (id && Number.isFinite(count) && count > 0) counts[id] = Math.floor(count)
      }
    }
    const streak = Number(data.streak)
    return {
      counts,
      muted: Boolean(data.muted),
      quickOpen: data.quickOpen === true,
      // Saves from before the repeat limit have no streak. They start at zero.
      streak: Number.isFinite(streak) && streak > 0 ? Math.floor(streak) : 0,
    }
  } catch {
    return { counts: {}, muted: false, streak: 0 }
  }
}

export function writeSave(save: SaveData) {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(save))
  } catch {
    // Storage can be blocked (private modes, "Block all cookies") or full.
    // The box keeps working for this visit; the collection just won't be remembered.
  }
}
