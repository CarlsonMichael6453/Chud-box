import type { Counts, SaveData } from './types'

export const SAVE_KEY = 'chud-box-v1'

export function loadSave(): SaveData {
  try {
    const raw = localStorage.getItem(SAVE_KEY)
    if (!raw) return { counts: {}, muted: false }
    const data = JSON.parse(raw) as Partial<SaveData>
    const counts: Counts = {}
    if (data.counts && typeof data.counts === 'object') {
      for (const [id, value] of Object.entries(data.counts)) {
        const count = Number(value)
        if (id && Number.isFinite(count) && count > 0) counts[id] = Math.floor(count)
      }
    }
    return { counts, muted: Boolean(data.muted) }
  } catch {
    return { counts: {}, muted: false }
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
