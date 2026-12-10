export type Chud = {
  id: string
  name: string
  tier: string
  video: string
  videoWeb: string
  thumbnail: string
  duration: number
}

export type Counts = Record<string, number>

export type SaveData = {
  counts: Counts
  muted: boolean
}
