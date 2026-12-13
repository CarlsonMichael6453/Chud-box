import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, MouseEvent as ReactMouseEvent, SyntheticEvent } from 'react'
import { flushSync } from 'react-dom'
import {
  REPEAT_LIMIT,
  applyPull,
  assetUrl,
  isPremium,
  nextStreak,
  ownedCount,
  parseManifest,
  premiumOdds,
  publicUrl,
  rollChud,
} from './logic'
import { buzz, playSound, stopSounds } from './sound'
import type { SoundName } from './sound'
import { SAVE_KEY, loadSave, writeSave } from './storage'
import type { Chud, Counts } from './types'

const BOX = {
  // See-through, so the box can wobble and glow without a square around it.
  idle: publicUrl('chud/box/box_closed_idle.webp'),
  shake: publicUrl('chud/box/box_shaking.jpg'),
  burst: publicUrl('chud/box/box_open_burst.jpg'),
  empty: publicUrl('chud/box/box_empty_open.jpg'),
  opening: publicUrl('chud/box/web/box_opening.mp4'),
}

/** A tap often lands twice. For this long after a clip starts, a tap on it doesn't skip it. */
const SKIP_GUARD_MS = 700

/** The paper bits that fall when the last chud is found. Fixed, so they look the same every time. */
const CONFETTI_COLORS = ['#ff4f86', '#2f6bff', '#f0b429', '#1f9d57']
/** Fixed sparks for a rare handoff. Same places every time, so the burst doesn't wander. */
const SPARKS: CSSProperties[] = [
  { left: '8%', top: '10%' },
  { left: '86%', top: '8%' },
  { left: '6%', top: '78%' },
  { left: '88%', top: '74%' },
  { left: '48%', top: '4%' },
  { left: '22%', top: '90%' },
  { left: '74%', top: '88%' },
].map((spot, index) => ({ ...spot, animationDelay: `${index * 35}ms` }))

const CONFETTI: CSSProperties[] = Array.from({ length: 28 }, (_, index) => ({
  left: `${(index * 37 + 11) % 100}%`,
  background: CONFETTI_COLORS[index % CONFETTI_COLORS.length],
  width: index % 3 === 0 ? 8 : 12,
  height: index % 3 === 0 ? 14 : 8,
  animationDelay: `${((index * 53) % 17) / 10}s`,
  animationDuration: `${2.4 + ((index * 29) % 14) / 10}s`,
}))

type Phase =
  | { kind: 'boot' }
  | { kind: 'error' }
  | { kind: 'home' }
  | { kind: 'opening'; fallback: boolean }
  | {
      kind: 'reveal'
      chud: Chud
      count: number
      isNew: boolean
      /** The repeat limit was reached, so the box had to hand over a new chud. */
      owed: boolean
      /** This pull found the last missing chud. */
      completes: boolean
      settled: boolean
      replayed: boolean
    }
  | { kind: 'collection' }
  | { kind: 'watch'; chud: Chud; settled: boolean }

type PileFilter = 'all' | 'missing' | 'rare'

/** A JPEG of the still, so the share sheet can open on the tap. WebP is not accepted everywhere. */
async function prepareStill(chud: Chud): Promise<File | null> {
  try {
    const response = await fetch(assetUrl(chud.thumbnail))
    if (!response.ok) return null
    const blob = await response.blob()
    const bitmap = await createImageBitmap(blob)
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(bitmap, 0, 0)
    bitmap.close()
    const jpeg = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.86))
    if (!jpeg) return null
    return new File([jpeg], `${chud.id}.jpg`, { type: 'image/jpeg' })
  } catch {
    return null
  }
}

/** A clip is on screen and still running (or should be). */
function clipRunning(phase: Phase): boolean {
  if (phase.kind === 'opening') return !phase.fallback
  if (phase.kind === 'reveal' || phase.kind === 'watch') return !phase.settled
  return false
}

export default function App() {
  const [phase, setPhase] = useState<Phase>({ kind: 'boot' })
  const [chuds, setChuds] = useState<Chud[]>([])
  const [counts, setCounts] = useState<Counts>({})
  const [quickOpen, setQuickOpen] = useState(false)
  const [muted, setMuted] = useState(false)
  const [streak, setStreak] = useState(0)
  const [shakeFrame, setShakeFrame] = useState<'shake' | 'burst'>('shake')
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [toast, setToast] = useState<string | null>(null)
  const [party, setParty] = useState(false)
  /** The phone blocked sound on the clip that's playing. The picture still runs. */
  const [soundBlocked, setSoundBlocked] = useState(false)
  /** The box image squashes on the tap, then fades as the opening video shows through. */
  const [popping, setPopping] = useState(false)
  /** The short handoff from the box video to the chud. */
  const [landing, setLanding] = useState(false)
  // Two clips, because a phone only allows sound on a video that play() was called on
  // during a tap. The box video uses the tap. The chud video is started (silently) in that
  // same tap, then actually shown when the box finishes.
  const openerRef = useRef<HTMLVideoElement>(null)
  const clipRef = useRef<HTMLVideoElement>(null)
  const phaseRef = useRef(phase)
  const chudsRef = useRef(chuds)
  const countsRef = useRef(counts)
  const mutedRef = useRef(muted)
  const quickOpenRef = useRef(false)
  const streakRef = useRef(0)
  const playToken = useRef(0)
  const openingSettled = useRef(false)
  const wantedSrc = useRef('')
  const shareFile = useRef<{ id: string; file: File } | null>(null)
  const stillFile = useRef<{ id: string; file: File } | null>(null)
  const toastTimer = useRef(0)
  const clipStartedAt = useRef(0)
  const collectionScroll = useRef(0)
  /** Bumped when the real chud playback starts, so a late "park the preview" can't pause it. */
  const primeGen = useRef(0)
  /** Rolled on the tap, so the chud clip can be unlocked before the box video ends. */
  const pendingPull = useRef<{ chud: Chud; owed: boolean; counts: Counts } | null>(null)
  const popTimer = useRef(0)
  const landTimer = useRef(0)

  phaseRef.current = phase
  chudsRef.current = chuds
  countsRef.current = counts
  mutedRef.current = muted

  useEffect(() => {
    const saved = loadSave()
    setCounts(saved.counts)
    setMuted(saved.muted)
    quickOpenRef.current = Boolean(saved.quickOpen)
    setQuickOpen(quickOpenRef.current)
    setStreak(saved.streak)
    countsRef.current = saved.counts
    mutedRef.current = saved.muted
    streakRef.current = saved.streak
  }, [])

  // The box open in two tabs: take the other tab's pulls (or its reset) instead of
  // overwriting them with this tab's older list on the next pull.
  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key !== null && event.key !== SAVE_KEY) return
      const saved = loadSave()
      countsRef.current = saved.counts
      streakRef.current = saved.streak
      mutedRef.current = saved.muted
      setCounts(saved.counts)
      setMuted(saved.muted)
      quickOpenRef.current = Boolean(saved.quickOpen)
      setQuickOpen(quickOpenRef.current)
      setStreak(saved.streak)
      // The other tab's mute has to win too, or the next pull here writes the old one back.
      if (openerRef.current) openerRef.current.muted = saved.muted
      if (clipRef.current) clipRef.current.muted = saved.muted
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  // Every screen starts at the top, except the collection after watching a chud from it,
  // which goes back to the row you were on.
  const screenKind = phase.kind
  useLayoutEffect(() => {
    if (screenKind === 'collection') {
      window.scrollTo(0, collectionScroll.current)
      return
    }
    if (screenKind !== 'watch') collectionScroll.current = 0
    window.scrollTo(0, 0)
  }, [screenKind])

  useEffect(() => {
    let cancel = false
    fetch(publicUrl('chud/manifest.json'), loadAttempt > 0 ? { cache: 'reload' } : undefined)
      .then((response) => {
        if (!response.ok) throw new Error(`manifest responded ${response.status}`)
        return response.json()
      })
      .then((data) => {
        if (cancel) return
        const list = parseManifest(data)
        if (list.length === 0) throw new Error('manifest has zero chuds')
        setChuds(list)
        setPhase({ kind: 'home' })
      })
      .catch((error: unknown) => {
        if (cancel) return
        console.warn('Chud Box could not load chud/manifest.json:', error)
        setPhase({ kind: 'error' })
      })
    return () => {
      cancel = true
    }
  }, [loadAttempt])

  useEffect(() => {
    if (phase.kind !== 'opening' || !phase.fallback) return
    setShakeFrame('shake')
    const burst = window.setTimeout(() => setShakeFrame('burst'), 1100)
    const done = window.setTimeout(() => finishOpening(), 2100)
    return () => {
      window.clearTimeout(burst)
      window.clearTimeout(done)
    }
  }, [phase])

  // Phones pause video when you switch apps or lock the screen. Pick the clip back up
  // when the page is visible again, and if the phone won't allow that, move on.
  useEffect(() => {
    function onVisible() {
      if (document.visibilityState !== 'visible') return
      const video = shownVideo()
      if (!video || !clipRunning(phaseRef.current) || !video.paused || video.ended) return
      const attempt = video.play()
      if (!attempt) return
      attempt.catch(() => {
        // Coming back with sound can be refused. Keep the picture going, quietly.
        if (mutedRef.current || video.muted) {
          skipClip()
          return
        }
        video.muted = true
        setSoundBlocked(true)
        const retry = video.play()
        if (retry) retry.catch(() => skipClip())
        else skipClip()
      })
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  // The still is small, so it is ready before the clip finishes and Share can open
  // the sheet on the tap. The video keeps loading in the background for Share the clip.
  const shareChudId = phase.kind === 'reveal' || phase.kind === 'watch' ? phase.chud.id : ''
  useEffect(() => {
    if (!shareChudId) return
    const current = phaseRef.current
    if (current.kind !== 'reveal' && current.kind !== 'watch') return
    const chud = current.chud
    let cancel = false
    if (stillFile.current?.id !== chud.id) {
      prepareStill(chud).then((file) => {
        if (cancel || !file) return
        stillFile.current = { id: chud.id, file }
      })
    }
    if (shareFile.current?.id !== chud.id && typeof navigator.canShare === 'function') {
      fetch(assetUrl(chud.videoWeb))
        .then((response) => (response.ok ? response.blob() : null))
        .then((blob) => {
          if (cancel || !blob) return
          shareFile.current = { id: chud.id, file: new File([blob], `${chud.id}.mp4`, { type: 'video/mp4' }) }
        })
        .catch(() => {
          // Share the clip falls back to a link.
        })
    }
    return () => {
      cancel = true
    }
  }, [shareChudId])

  // The finish card closes on Escape, like any pop-up.
  useEffect(() => {
    if (!party) return
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setParty(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [party])

  function persist(nextCounts: Counts, nextMuted: boolean, nextRepeats: number = streakRef.current) {
    countsRef.current = nextCounts
    mutedRef.current = nextMuted
    streakRef.current = nextRepeats
    setCounts(nextCounts)
    setMuted(nextMuted)
    setStreak(nextRepeats)
    writeSave({ counts: nextCounts, muted: nextMuted, quickOpen: quickOpenRef.current, streak: nextRepeats })
  }

  /** The app's own small sounds, and a buzz on phones that can. The sound button rules both. */
  function feedback(sound: SoundName, pattern?: number | number[]) {
    if (mutedRef.current) return
    playSound(sound)
    if (pattern !== undefined) buzz(pattern)
  }

  /** A tick for every button that has no sound of its own. */
  function onAnyTap(event: ReactMouseEvent<HTMLDivElement>) {
    const target = event.target
    if (!(target instanceof Element)) return
    const button = target.closest('button')
    if (!button || button.disabled || button.dataset.ownSound !== undefined) return
    feedback('tick')
  }

  function toggleSound() {
    if (!mutedRef.current) stopSounds()
    persist(countsRef.current, !mutedRef.current)
    setSoundBlocked(false)
    const audible = !mutedRef.current
    if (openerRef.current) openerRef.current.muted = !audible
    if (clipRef.current) clipRef.current.muted = !audible
    // Heard only when the sound has just come back on. A tap, so the phone allows it.
    feedback('tick')
  }

  /** Whichever clip is actually on screen. */
  function shownVideo(): HTMLVideoElement | null {
    const kind = phaseRef.current.kind
    if (kind === 'opening') return openerRef.current
    if (kind === 'reveal' || kind === 'watch') return clipRef.current
    return null
  }

  function sameSource(video: HTMLVideoElement): boolean {
    if (!wantedSrc.current) return false
    if (video.currentSrc === wantedSrc.current) return true
    // Safari can leave currentSrc empty when a file fails before it is selected.
    const attr = video.getAttribute('src') || video.src
    if (!attr) return false
    try {
      return new URL(attr, window.location.href).href === wantedSrc.current
    } catch {
      return false
    }
  }

  function settle() {
    const current = phaseRef.current
    if ((current.kind !== 'reveal' && current.kind !== 'watch') || current.settled) return
    const next = { ...current, settled: true }
    // Set here as well as on the next draw, so a second call right behind this one stops above.
    phaseRef.current = next
    setPhase(next)
    setSoundBlocked(false)
    // The name is up: say so, once per pull. The clip has finished, so the two don't talk over each other.
    if (current.kind !== 'reveal' || current.replayed) return
    if (current.completes) {
      setParty(true)
      feedback('complete', [30, 60, 30, 60, 120])
    } else if (!current.isNew) {
      feedback('repeat')
    } else if (isPremium(current.chud)) {
      feedback('rare', [20, 50, 40])
    } else {
      feedback('fresh', 20)
    }
  }

  /**
   * Start `src` on `video`. `takeover` means this is the chud clip that was previewed on the
   * tap: cancel that preview so it can't pause the real play, and start from the beginning.
   * Phones refuse a second unmuted play() that isn't inside a tap. When that happens the
   * picture still plays, with a "tap for sound" button (that tap is allowed to unmute).
   */
  function playOn(video: HTMLVideoElement | null, src: string, poster: string, takeover = false) {
    if (!video) return
    if (takeover) {
      primeGen.current += 1
      video.pause()
    }
    playToken.current += 1
    const token = playToken.current
    clipStartedAt.current = performance.now()
    const absolute = new URL(src, window.location.href).href
    wantedSrc.current = absolute
    video.poster = poster
    video.playsInline = true
    video.volume = 1
    // Setting src again reloads the file and drops the unlock the tap just earned.
    const already = video.src === absolute || video.currentSrc === absolute
    if (!already) video.src = src
    else if (video.currentTime > 0.05) {
      try {
        video.currentTime = 0
      } catch {
        // Not seekable until the metadata arrives. play() starts at the beginning anyway.
      }
    }
    const wantSound = !mutedRef.current
    setSoundBlocked(false)
    video.muted = !wantSound
    const giveUp = () => {
      if (token !== playToken.current) return
      const current = phaseRef.current
      if (current.kind === 'opening' && !current.fallback) {
        setPhase({ kind: 'opening', fallback: true })
        return
      }
      settle()
    }
    const attempt = video.play()
    if (!attempt) return
    attempt.catch(() => {
      if (token !== playToken.current || !wantSound) {
        if (token === playToken.current) giveUp()
        return
      }
      video.muted = true
      setSoundBlocked(true)
      const retry = video.play()
      if (!retry) {
        giveUp()
        return
      }
      retry.catch(() => giveUp())
    })
  }

  /**
   * Play the chud's clip with the volume down, then park it at the start. The play() is
   * inside the tap, which is what lets the phone play it with sound when the box video ends.
   */
  function primeClip(chud: Chud) {
    const video = clipRef.current
    if (!video) return
    const gen = ++primeGen.current
    video.poster = assetUrl(chud.thumbnail)
    video.playsInline = true
    video.volume = 0
    video.muted = mutedRef.current
    video.src = assetUrl(chud.videoWeb)
    const park = () => {
      if (gen !== primeGen.current || phaseRef.current.kind !== 'opening') return
      video.pause()
      try {
        video.currentTime = 0
      } catch {
        // Metadata may still be on the way. The real play seeks to the start.
      }
      video.volume = 1
    }
    const attempt = video.play()
    if (!attempt) return
    attempt.then(park).catch(() => {
      if (gen !== primeGen.current) return
      video.muted = true
      const retry = video.play()
      if (retry) retry.then(park).catch(() => {})
    })
  }

  /** Tap on a running clip: skip the box, or jump to the name and buttons. */
  function skipClip() {
    const current = phaseRef.current
    if (current.kind === 'opening' && !current.fallback) {
      openerRef.current?.pause()
      finishOpening()
      return
    }
    if ((current.kind === 'reveal' || current.kind === 'watch') && !current.settled) {
      clipRef.current?.pause()
      settle()
    }
  }

  /** The tap itself. A second tap right after the one that started the clip doesn't count. */
  function onSkipTap() {
    if (performance.now() - clipStartedAt.current < SKIP_GUARD_MS) return
    skipClip()
  }

  function finishOpening() {
    if (openingSettled.current) return
    openingSettled.current = true
    const pool = chudsRef.current
    const pending = pendingPull.current
    pendingPull.current = null
    const counts = countsRef.current
    // Another tab may have pulled while the box was opening. Roll again so pity stays honest.
    const usePending = pending !== null && pending.counts === counts
    const chud = usePending ? pending.chud : rollChud(pool, Math.random, counts, streakRef.current)
    const owed = usePending ? pending.owed : streakRef.current >= REPEAT_LIMIT
    const result = applyPull(counts, chud.id)
    const completes = result.isNew && ownedCount(pool, result.counts) === pool.length
    persist(result.counts, mutedRef.current, nextStreak(streakRef.current, result.isNew))
    // The rare tease belongs under the box, not over the chud's own voice.
    stopSounds()
    openerRef.current?.pause()
    setLanding(true)
    window.clearTimeout(landTimer.current)
    landTimer.current = window.setTimeout(() => setLanding(false), 640)
    flushSync(() => {
      setPhase({
        kind: 'reveal',
        chud,
        count: result.count,
        isNew: result.isNew,
        owed: owed && result.isNew,
        completes,
        settled: false,
        replayed: false,
      })
    })
    playOn(clipRef.current, assetUrl(chud.videoWeb), assetUrl(chud.thumbnail), true)
  }

  function onVideoEnded(event: SyntheticEvent<HTMLVideoElement>) {
    if (event.currentTarget !== shownVideo()) return
    const current = phaseRef.current
    if (current.kind === 'opening') {
      finishOpening()
      return
    }
    settle()
  }

  function onVideoError(event: SyntheticEvent<HTMLVideoElement>) {
    const video = event.currentTarget
    if (video !== shownVideo() || !sameSource(video)) return
    // Swapping clips aborts the previous load. That is not a broken file.
    if (video.error?.code === 1) return
    const current = phaseRef.current
    if (current.kind === 'opening' && !current.fallback) {
      setPhase({ kind: 'opening', fallback: true })
      return
    }
    settle()
  }

  function openBox() {
    const pool = chudsRef.current
    const current = phaseRef.current
    if (pool.length === 0 || !(current.kind === 'home' || (current.kind === 'reveal' && current.settled))) return
    openingSettled.current = false
    setParty(false)
    const owed = streakRef.current >= REPEAT_LIMIT
    const chud = rollChud(pool, Math.random, countsRef.current, streakRef.current)
    pendingPull.current = { chud, owed, counts: countsRef.current }
    feedback('tap', 12)
    // Only skip the box animation. Use the same pull, credit and character playback.
    if (quickOpenRef.current && ownedCount(pool, countsRef.current) > 0) {
      finishOpening()
      return
    }
    if (isPremium(chud)) feedback('shine')
    setPopping(true)
    window.clearTimeout(popTimer.current)
    popTimer.current = window.setTimeout(() => setPopping(false), 360)
    flushSync(() => {
      setPhase({ kind: 'opening', fallback: false })
    })
    // Prime first, while the tap still counts, then play the box.
    primeClip(chud)
    playOn(openerRef.current, BOX.opening, BOX.idle)
  }

  function replay(chud: Chud) {
    const current = phaseRef.current
    if (current.kind === 'reveal') {
      // The name is out of the bag by now, so it stays up while the clip runs again.
      flushSync(() => {
        setPhase({ ...current, settled: false, replayed: true })
      })
    } else if (current.kind === 'watch') {
      flushSync(() => {
        setPhase({ ...current, settled: false })
      })
    }
    playOn(clipRef.current, assetUrl(chud.videoWeb), assetUrl(chud.thumbnail), true)
  }

  function watch(chud: Chud) {
    collectionScroll.current = window.scrollY
    flushSync(() => {
      setPhase({ kind: 'watch', chud, settled: false })
    })
    playOn(clipRef.current, assetUrl(chud.videoWeb), assetUrl(chud.thumbnail), true)
  }

  /** The sound button is on, but this phone wouldn't start the clip with sound. */
  function unlockSound(event: ReactMouseEvent<HTMLButtonElement>) {
    event.stopPropagation()
    setSoundBlocked(false)
    const video = shownVideo()
    if (!video) return
    video.muted = false
    video.volume = 1
    const attempt = video.play()
    if (attempt) {
      attempt.catch(() => {
        video.muted = true
        setSoundBlocked(true)
      })
    }
  }

  /**
   * Leave the clip that's up. A reveal that hasn't finished still settles, so the last
   * chud's celebration isn't lost by opening the collection mid-clip.
   */
  function leave(next: Phase) {
    const current = phaseRef.current
    if (current.kind === 'opening') {
      openingSettled.current = true
      pendingPull.current = null
      primeGen.current += 1
      openerRef.current?.pause()
      clipRef.current?.pause()
      stopSounds()
      setPopping(false)
      setPhase(next)
      return
    }
    if ((current.kind === 'reveal' || current.kind === 'watch') && !current.settled) {
      shownVideo()?.pause()
      settle()
    } else {
      shownVideo()?.pause()
    }
    setPhase(next)
  }

  function retryLoad() {
    setPhase({ kind: 'boot' })
    setLoadAttempt((attempt) => attempt + 1)
  }

  function showToast(message: string) {
    setToast(message)
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(null), 2200)
  }

  function shareText(chud: Chud) {
    const link = new URL(publicUrl(''), window.location.href).href
    return { link, text: `I got ${chud.name} out of the Chud Box!` }
  }

  function shareQuietly(error: unknown) {
    if (error instanceof DOMException && error.name === 'AbortError') return
    showToast("Couldn't open sharing here")
  }

  function shareLink(chud: Chud) {
    const { link, text } = shareText(chud)
    if (typeof navigator.share === 'function') {
      navigator.share({ title: 'Chud Box', text, url: link }).catch(shareQuietly)
      return
    }
    if (navigator.clipboard) {
      navigator.clipboard.writeText(`${text} ${link}`).then(
        () => showToast('Link copied'),
        () => showToast("Couldn't copy the link"),
      )
      return
    }
    showToast("Sharing isn't available in this browser")
  }

  /** The picture and the link, already in memory, so the sheet opens on this tap. */
  function shareStill(chud: Chud) {
    const { link, text } = shareText(chud)
    const still = stillFile.current?.id === chud.id ? stillFile.current.file : null
    if (still && navigator.canShare?.({ files: [still] })) {
      navigator.share({ files: [still], title: chud.name, text: `${text} ${link}` }).catch(shareQuietly)
      return
    }
    shareLink(chud)
  }

  /** The video, if it has finished downloading. Otherwise say so and leave the tap unused. */
  function shareClip(chud: Chud) {
    const { link, text } = shareText(chud)
    const file = shareFile.current?.id === chud.id ? shareFile.current.file : null
    if (file && navigator.canShare?.({ files: [file] })) {
      navigator.share({ files: [file], title: chud.name, text: `${text} ${link}` }).catch(shareQuietly)
      return
    }
    if (file) {
      shareLink(chud)
      return
    }
    showToast('The clip is still loading')
  }

  function resetCollection() {
    const ok = window.confirm('Clear every chud from this browser? The box stays. The collection goes.')
    if (!ok) return
    persist({}, mutedRef.current, 0)
  }

  const found = ownedCount(chuds, counts)
  const premiumCount = chuds.filter(isPremium).length
  const showVideo =
    (phase.kind === 'opening' && !phase.fallback) ||
    phase.kind === 'reveal' ||
    phase.kind === 'watch'
  const shownChud = phase.kind === 'reveal' || phase.kind === 'watch' ? phase.chud : null
  const premiumShow = shownChud !== null && isPremium(shownChud)
  const running = clipRunning(phase)
  const named = phase.kind === 'reveal' && (phase.settled || phase.replayed)
  const inCollection = phase.kind === 'collection'
  const complete = chuds.length > 0 && found === chuds.length
  const pityLine =
    complete || streak < 2
      ? ''
      : streak >= REPEAT_LIMIT
        ? 'The next one is new. The box promised.'
        : streak >= 3
          ? 'The box owes you one soon.'
          : 'The box is paying attention.'

  const quickOpenControl = (
    <label className="quick-open" title="Skip the box animation and go straight to the character">
      <input
        type="checkbox"
        checked={quickOpen}
        onChange={(event) => {
          quickOpenRef.current = event.target.checked
          setQuickOpen(event.target.checked)
          persist(countsRef.current, mutedRef.current)
        }}
      />
      Quick Open
    </label>
  )

  let kicker = ''
  if (phase.kind === 'opening') kicker = "hands off, it's happening"
  if (phase.kind === 'reveal') {
    kicker = named
      ? premiumShow
        ? 'rare pull!'
        : phase.owed
          ? 'the box owed you one'
          : 'say hello'
      : premiumShow
        ? 'ooh, something shiny'
        : 'fresh out of the box'
  }
  if (phase.kind === 'watch') kicker = 'from the pile'

  return (
    <div className="phone" onClickCapture={onAnyTap}>
      <header className="topbar">
        <button
          className="icon-button"
          type="button"
          onClick={toggleSound}
          aria-pressed={!muted}
          aria-label={muted ? 'Sound off' : 'Sound on'}
          data-own-sound=""
        >
          {muted ? <SpeakerOff /> : <SpeakerOn />}
        </button>
        <p className="brand">
          Chud Box
          <small>by KoiFlame Studios</small>
        </p>
        <button
          className="icon-button"
          type="button"
          onClick={() => leave(inCollection ? { kind: 'home' } : { kind: 'collection' })}
          aria-label={inCollection ? 'Back to the box' : 'Open collection'}
          disabled={phase.kind === 'boot' || phase.kind === 'error'}
        >
          {inCollection ? <CloseIcon /> : <AlbumIcon />}
          {!inCollection && <span className={`count-pip${complete ? ' gold' : ''}`}>{found}</span>}
        </button>
      </header>

      <main className="stage-wrap">
        {phase.kind === 'boot' && (
          <section className="panel">
            <p className="kicker">shaking the packing peanuts</p>
            <h1>One sec.</h1>
            <p>The box is waking up.</p>
          </section>
        )}

        {phase.kind === 'error' && (
          <section className="panel">
            <p className="kicker">the box is stuck</p>
            <h1>No chuds yet.</h1>
            <p>The chuds couldn't load. Check your connection and give it another shake.</p>
            <button className="primary retry" type="button" onClick={retryLoad}>
              Try again
            </button>
          </section>
        )}

        {phase.kind === 'home' && (
          <section className="home">
            <p className="kicker">mystery squares, zero dignity</p>
            <h1>
              Chud
              <span> Box</span>
            </h1>
            <p className="lede">Tap the box. Something square and confused falls out.</p>
            <button className="box-hit" type="button" onClick={openBox} aria-label="Open the chud box" data-own-sound="">
              <img className={`box-idle${complete ? ' gold' : ''}`} src={BOX.idle} alt="" />
              <span className="tap-pill">tap me</span>
            </button>
            <p className="status">
              {found} / {chuds.length} found
              {complete ? (
                <span>You found every chud. The box salutes you.</span>
              ) : pityLine ? (
                <span className="pity">{pityLine}</span>
              ) : (
                premiumCount > 0 && <span>Rare chuds turn up about {premiumOdds()} boxes.</span>
              )}
            </p>
            {found > 0 && quickOpenControl}
          </section>
        )}

        {showVideo || (phase.kind === 'opening' && phase.fallback) ? (
          <section className="play-screen">
            <p className="kicker">{kicker}</p>
            <div className="title-slot">
              {phase.kind === 'opening' && <h1>Opening…</h1>}
              {phase.kind === 'reveal' && named && (
                <RevealCopy chud={phase.chud} count={phase.count} isNew={phase.isNew} />
              )}
              {phase.kind === 'watch' && (
                <h1 className={`chud-name${phase.settled ? ' arrive' : ''}`}>
                  {phase.chud.name}
                  {isPremium(phase.chud) && <em className="premium-badge">rare</em>}
                </h1>
              )}
            </div>
            {phase.kind === 'opening' && phase.fallback && (
              <div className="frame">
                <img src={shakeFrame === 'shake' ? BOX.shake : BOX.burst} alt="" />
              </div>
            )}
          </section>
        ) : null}

        <div className={`frame ${showVideo ? 'live' : 'parked'}${showVideo && premiumShow ? ' premium' : ''}${landing && showVideo ? ' landing' : ''}`} aria-hidden={!showVideo}>
          <video
            ref={clipRef}
            className={phase.kind === 'reveal' || phase.kind === 'watch' ? 'shown' : 'behind'}
            playsInline
            preload="auto"
            muted={muted || soundBlocked}
            onEnded={onVideoEnded}
            onError={onVideoError}
          />
          <video
            ref={openerRef}
            className={phase.kind === 'opening' && !phase.fallback ? 'shown' : 'behind'}
            playsInline
            preload="auto"
            muted={muted || soundBlocked}
            onEnded={onVideoEnded}
            onError={onVideoError}
          />
          {showVideo && premiumShow && <span className="gild-sheen" aria-hidden="true" />}
          {landing && showVideo && <span className={`land-flash${premiumShow ? ' gold' : ''}`} aria-hidden="true" />}
          {landing && showVideo && premiumShow && (
            <span className="sparks" aria-hidden="true">
              {SPARKS.map((spark, index) => (
                <i key={index} style={spark} />
              ))}
            </span>
          )}
          {popping && phase.kind === 'opening' && !phase.fallback && <img className="open-pop" src={BOX.idle} alt="" />}
          {showVideo && running && soundBlocked && (
            <button className="sound-unlock" type="button" onClick={unlockSound} data-own-sound="">
              Tap for sound
            </button>
          )}
          {showVideo && running && (
            <button className="skip-hit" type="button" onClick={onSkipTap} aria-label="Skip" data-own-sound="">
              <span className="skip-pill">tap to skip</span>
            </button>
          )}
        </div>

        {phase.kind === 'reveal' && phase.settled && (
          <div className="actions arrive">
            <button className="primary" type="button" onClick={() => replay(phase.chud)}>
              Replay
            </button>
            <button className="ghost share" type="button" onClick={() => shareStill(phase.chud)}>
              Share
            </button>
            <button className="secondary wide" type="button" onClick={openBox} data-own-sound="">
              Open another
            </button>
            {quickOpenControl}
            <button className="clip-share" type="button" onClick={() => shareClip(phase.chud)}>
              Share the clip
            </button>
          </div>
        )}

        {phase.kind === 'watch' && phase.settled && (
          <div className="actions arrive">
            <button className="primary" type="button" onClick={() => replay(phase.chud)}>
              Replay
            </button>
            <button className="ghost share" type="button" onClick={() => shareStill(phase.chud)}>
              Share
            </button>
            <button className="secondary wide" type="button" onClick={() => setPhase({ kind: 'collection' })}>
              Back to collection
            </button>
            <button className="clip-share wide" type="button" onClick={() => shareClip(phase.chud)}>
              Share the clip
            </button>
          </div>
        )}

        {phase.kind === 'opening' && phase.fallback && (
          <p className="hint">Video didn't start, so the box is shaking the old-fashioned way.</p>
        )}

        {phase.kind === 'collection' && (
          <Collection
            chuds={chuds}
            counts={counts}
            onWatch={watch}
            onHome={() => setPhase({ kind: 'home' })}
            onReset={resetCollection}
          />
        )}
      </main>

      {party && (
        <div className="party" role="dialog" aria-modal="true" aria-labelledby="party-title">
          <div className="confetti" aria-hidden="true">
            {CONFETTI.map((piece, index) => (
              <i key={index} style={piece} />
            ))}
          </div>
          <div className="party-card">
            <p className="kicker">the box has no secrets left</p>
            <h1 id="party-title">
              All {chuds.length}
              <span> found!</span>
            </h1>
            <img src={BOX.burst} alt="" />
            <p>Every chud is yours. The box is very proud, in a cardboard way.</p>
            <div className="actions stack">
              <button
                className="primary"
                type="button"
                autoFocus
                onClick={() => {
                  setParty(false)
                  clipRef.current?.pause()
                  setPhase({ kind: 'collection' })
                }}
              >
                See the collection
              </button>
              <button className="secondary" type="button" onClick={() => setParty(false)}>
                Keep opening
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <p className="toast" role="status">
          {toast}
        </p>
      )}
    </div>
  )
}

function RevealCopy({ chud, count, isNew }: { chud: Chud; count: number; isNew: boolean }) {
  return (
    <div className="reveal-copy arrive">
      <h1 className="chud-name">
        {chud.name}
        {isPremium(chud) && <em className="premium-badge">rare</em>}
      </h1>
      {isNew ? <p className="tag new">NEW!</p> : <p className="tag dupe">×{count}</p>}
    </div>
  )
}

function Collection({
  chuds,
  counts,
  onWatch,
  onHome,
  onReset,
}: {
  chuds: Chud[]
  counts: Counts
  onWatch: (chud: Chud) => void
  onHome: () => void
  onReset: () => void
}) {
  const found = ownedCount(chuds, counts)
  const complete = chuds.length > 0 && found === chuds.length
  const [filter, setFilter] = useState<PileFilter>('all')
  const shown = chuds.filter((chud) => {
    if (filter === 'missing') return (counts[chud.id] ?? 0) === 0
    if (filter === 'rare') return isPremium(chud)
    return true
  })
  return (
    <section className="collection">
      <div className="collection-head">
        <div>
          <p className="kicker">{complete ? 'the whole pile' : 'the pile'}</p>
          <h1>Collection</h1>
        </div>
        <p className={`found${complete ? ' gold' : ''}`}>
          {found}
          <span>/{chuds.length}</span>
        </p>
      </div>
      {found === 0 && <p className="lede">Nothing yet. The locked slots are just squares with secrets.</p>}
      {complete ? (
        <p className="lede">
          <strong className="tag complete">complete!</strong> Every chud found. Tap one to watch it again.
        </p>
      ) : (
        found > 0 && (
          <p className="lede">
            The box plays fair: after {REPEAT_LIMIT} repeats in a row, the next one is new.
          </p>
        )
      )}
      <div className="filters" role="group" aria-label="Filter the pile">
        {(
          [
            ['all', 'All'],
            ['missing', 'Missing'],
            ['rare', 'Rare'],
          ] as const
        ).map(([id, label]) => (
          <button key={id} type="button" className={filter === id ? 'on' : ''} aria-pressed={filter === id} onClick={() => setFilter(id)}>
            {label}
          </button>
        ))}
      </div>
      {shown.length === 0 && filter === 'missing' && <p className="lede">No gaps left. That's the whole pile.</p>}
      <ul className="grid">
        {shown.map((chud) => {
          const count = counts[chud.id] ?? 0
          const owned = count > 0
          return (
            <li key={chud.id}>
              <button
                type="button"
                className={`slot ${owned ? 'owned' : 'locked'}${owned && isPremium(chud) ? ' premium' : ''}`}
                onClick={() => owned && onWatch(chud)}
                disabled={!owned}
                aria-label={owned ? `Replay ${chud.name}` : 'Locked chud'}
              >
                <span className="thumb">
                  {owned ? <img src={assetUrl(chud.thumbnail)} alt="" loading="lazy" /> : <span className="mystery">?</span>}
                  {owned && count > 1 && <span className="dup-pip">×{count}</span>}
                  {owned && isPremium(chud) && <span className="mini-premium">rare</span>}
                  {owned && isPremium(chud) && <span className="gild-sheen" aria-hidden="true" />}
                </span>
                <span className="slot-name">{owned ? chud.name : '???'}</span>
              </button>
            </li>
          )
        })}
      </ul>
      <div className="actions stack">
        <button className="primary" type="button" onClick={onHome}>
          Back to the box
        </button>
        <button className="ghost" type="button" onClick={onReset}>
          Reset collection
        </button>
      </div>
      <p className="credit">Chud Box is a KoiFlame Studios game.</p>
    </section>
  )
}

function SpeakerOn() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 9h4l5-4v14l-5-4H4z" />
      <path d="M16 9c1.2.8 2 2.3 2 3s-.8 2.2-2 3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

function SpeakerOff() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 9h4l5-4v14l-5-4H4z" />
      <path d="M16 10l5 5M21 10l-5 5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  )
}

function AlbumIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </svg>
  )
}
