import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { applyPull, assetUrl, isPremium, ownedCount, parseManifest, premiumOdds, publicUrl, rollChud } from './logic'
import { SAVE_KEY, loadSave, writeSave } from './storage'
import type { Chud, Counts } from './types'

const BOX = {
  idle: publicUrl('chud/box/box_closed_idle.jpg'),
  shake: publicUrl('chud/box/box_shaking.jpg'),
  burst: publicUrl('chud/box/box_open_burst.jpg'),
  empty: publicUrl('chud/box/box_empty_open.jpg'),
  opening: publicUrl('chud/box/web/box_opening.mp4'),
}

/** A tap often lands twice. For this long after a clip starts, a tap on it doesn't skip it. */
const SKIP_GUARD_MS = 700

type Phase =
  | { kind: 'boot' }
  | { kind: 'error' }
  | { kind: 'home' }
  | { kind: 'opening'; fallback: boolean }
  | { kind: 'reveal'; chud: Chud; count: number; isNew: boolean; settled: boolean; replayed: boolean }
  | { kind: 'collection' }
  | { kind: 'watch'; chud: Chud; settled: boolean }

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
  const [muted, setMuted] = useState(false)
  const [shakeFrame, setShakeFrame] = useState<'shake' | 'burst'>('shake')
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [toast, setToast] = useState<string | null>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const phaseRef = useRef(phase)
  const chudsRef = useRef(chuds)
  const countsRef = useRef(counts)
  const mutedRef = useRef(muted)
  const playToken = useRef(0)
  const openingSettled = useRef(false)
  const wantedSrc = useRef('')
  const shareFile = useRef<{ id: string; file: File } | null>(null)
  const toastTimer = useRef(0)
  const clipStartedAt = useRef(0)
  const collectionScroll = useRef(0)

  phaseRef.current = phase
  chudsRef.current = chuds
  countsRef.current = counts
  mutedRef.current = muted

  useEffect(() => {
    const saved = loadSave()
    setCounts(saved.counts)
    setMuted(saved.muted)
    countsRef.current = saved.counts
    mutedRef.current = saved.muted
  }, [])

  // The box open in two tabs: take the other tab's pulls (or its reset) instead of
  // overwriting them with this tab's older list on the next pull.
  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key !== null && event.key !== SAVE_KEY) return
      const saved = loadSave()
      countsRef.current = saved.counts
      setCounts(saved.counts)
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
      const video = videoRef.current
      if (!video || !clipRunning(phaseRef.current) || !video.paused || video.ended) return
      const attempt = video.play()
      if (attempt) attempt.catch(() => skipClip())
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  // Get the clip ready to share while people look at the result, so the share
  // sheet can open straight from the tap (iPhone needs that).
  useEffect(() => {
    if ((phase.kind !== 'reveal' && phase.kind !== 'watch') || !phase.settled) return
    if (typeof navigator.canShare !== 'function') return
    const chud = phase.chud
    if (shareFile.current?.id === chud.id) return
    let cancel = false
    fetch(assetUrl(chud.videoWeb))
      .then((response) => (response.ok ? response.blob() : null))
      .then((blob) => {
        if (cancel || !blob) return
        shareFile.current = { id: chud.id, file: new File([blob], `${chud.id}.mp4`, { type: 'video/mp4' }) }
      })
      .catch(() => {
        // Sharing falls back to a link.
      })
    return () => {
      cancel = true
    }
  }, [phase])

  function persist(nextCounts: Counts, nextMuted: boolean) {
    countsRef.current = nextCounts
    mutedRef.current = nextMuted
    setCounts(nextCounts)
    setMuted(nextMuted)
    writeSave({ counts: nextCounts, muted: nextMuted })
  }

  function toggleSound() {
    persist(countsRef.current, !mutedRef.current)
    const video = videoRef.current
    if (video) video.muted = mutedRef.current
  }

  function settle() {
    const current = phaseRef.current
    if ((current.kind === 'reveal' || current.kind === 'watch') && !current.settled) {
      setPhase({ ...current, settled: true })
    }
  }

  function playClip(src: string, poster: string) {
    const video = videoRef.current
    if (!video) return
    playToken.current += 1
    const token = playToken.current
    clipStartedAt.current = performance.now()
    wantedSrc.current = new URL(src, window.location.href).href
    video.muted = mutedRef.current
    // The still shows while the clip loads, and stays if the clip can't play (offline, blocked).
    video.poster = poster
    video.src = src
    video.load()
    const attempt = video.play()
    if (attempt) {
      attempt.catch(() => {
        if (token !== playToken.current) return
        const current = phaseRef.current
        if (current.kind === 'opening') {
          setPhase({ kind: 'opening', fallback: true })
          return
        }
        // The phone wouldn't start the clip on its own (Low Power Mode, autoplay rules).
        // Show the name and buttons; Replay is a tap, so it can play.
        settle()
      })
    }
  }

  /** Tap on a running clip: skip the box, or jump to the name and buttons. */
  function skipClip() {
    const current = phaseRef.current
    if (current.kind === 'opening' && !current.fallback) {
      videoRef.current?.pause()
      finishOpening()
      return
    }
    if ((current.kind === 'reveal' || current.kind === 'watch') && !current.settled) {
      videoRef.current?.pause()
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
    const chud = rollChud(pool)
    const result = applyPull(countsRef.current, chud.id)
    persist(result.counts, mutedRef.current)
    flushSync(() => {
      setPhase({
        kind: 'reveal',
        chud,
        count: result.count,
        isNew: result.isNew,
        settled: false,
        replayed: false,
      })
    })
    playClip(assetUrl(chud.videoWeb), assetUrl(chud.thumbnail))
  }

  function onVideoEnded() {
    const current = phaseRef.current
    if (current.kind === 'opening') {
      finishOpening()
      return
    }
    settle()
  }

  function onVideoError() {
    const video = videoRef.current
    if (!video || !wantedSrc.current || video.currentSrc !== wantedSrc.current) return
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
    openingSettled.current = false
    flushSync(() => {
      setPhase({ kind: 'opening', fallback: false })
    })
    playClip(BOX.opening, BOX.idle)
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
    playClip(assetUrl(chud.videoWeb), assetUrl(chud.thumbnail))
  }

  function watch(chud: Chud) {
    collectionScroll.current = window.scrollY
    flushSync(() => {
      setPhase({ kind: 'watch', chud, settled: false })
    })
    playClip(assetUrl(chud.videoWeb), assetUrl(chud.thumbnail))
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

  function share(chud: Chud) {
    const link = new URL(publicUrl(''), window.location.href).href
    const text = `I got ${chud.name} out of the Chud Box!`
    const file = shareFile.current?.id === chud.id ? shareFile.current.file : null
    const quietly = (error: unknown) => {
      if (error instanceof DOMException && error.name === 'AbortError') return
      showToast("Couldn't open sharing here")
    }
    if (file && navigator.canShare?.({ files: [file] })) {
      navigator.share({ files: [file], title: chud.name, text: `${text} ${link}` }).catch(quietly)
      return
    }
    if (typeof navigator.share === 'function') {
      navigator.share({ title: 'Chud Box', text, url: link }).catch(quietly)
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

  function resetCollection() {
    const ok = window.confirm('Clear every chud from this browser? The box stays. The collection goes.')
    if (!ok) return
    persist({}, mutedRef.current)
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

  let kicker = ''
  if (phase.kind === 'opening') kicker = "hands off, it's happening"
  if (phase.kind === 'reveal') {
    kicker = named
      ? premiumShow
        ? 'premium pull!'
        : 'say hello'
      : premiumShow
        ? 'ooh, something shiny'
        : 'fresh out of the box'
  }
  if (phase.kind === 'watch') kicker = 'from the pile'

  return (
    <div className="phone">
      <header className="topbar">
        <button className="icon-button" type="button" onClick={toggleSound} aria-pressed={!muted} aria-label={muted ? 'Sound off' : 'Sound on'}>
          {muted ? <SpeakerOff /> : <SpeakerOn />}
        </button>
        <p className="brand">Chud Box</p>
        <button
          className="icon-button"
          type="button"
          onClick={() => {
            videoRef.current?.pause()
            setPhase(inCollection ? { kind: 'home' } : { kind: 'collection' })
          }}
          aria-label={inCollection ? 'Back to the box' : 'Open collection'}
          disabled={phase.kind === 'boot' || phase.kind === 'error'}
        >
          {inCollection ? <CloseIcon /> : <AlbumIcon />}
          {!inCollection && <span className="count-pip">{found}</span>}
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
            <button className="box-hit" type="button" onClick={openBox} aria-label="Open the chud box">
              <img className="box-idle" src={BOX.idle} alt="" />
              <span className="tap-pill">tap me</span>
            </button>
            <p className="status">
              {found} / {chuds.length} found
              {premiumCount > 0 && <span>Premium chuds turn up about {premiumOdds()} boxes.</span>}
            </p>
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
                <h1 className="chud-name">
                  {phase.chud.name}
                  {isPremium(phase.chud) && <em className="premium-badge">premium</em>}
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

        <div className={`frame ${showVideo ? 'live' : 'parked'}${showVideo && premiumShow ? ' premium' : ''}`} aria-hidden={!showVideo}>
          <video
            ref={videoRef}
            playsInline
            preload="auto"
            muted={muted}
            onEnded={onVideoEnded}
            onError={onVideoError}
          />
          {showVideo && running && (
            <button className="skip-hit" type="button" onClick={onSkipTap} aria-label="Skip">
              <span className="skip-pill">tap to skip</span>
            </button>
          )}
        </div>

        {phase.kind === 'reveal' && phase.settled && (
          <div className="actions">
            <button className="primary" type="button" onClick={() => replay(phase.chud)}>
              Replay
            </button>
            <button className="ghost share" type="button" onClick={() => share(phase.chud)}>
              Share
            </button>
            <button className="secondary wide" type="button" onClick={openBox}>
              Open another
            </button>
          </div>
        )}

        {phase.kind === 'watch' && phase.settled && (
          <div className="actions">
            <button className="primary" type="button" onClick={() => replay(phase.chud)}>
              Replay
            </button>
            <button className="ghost share" type="button" onClick={() => share(phase.chud)}>
              Share
            </button>
            <button className="secondary wide" type="button" onClick={() => setPhase({ kind: 'collection' })}>
              Back to collection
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
    <div className="reveal-copy">
      <h1 className="chud-name">
        {chud.name}
        {isPremium(chud) && <em className="premium-badge">premium</em>}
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
  return (
    <section className="collection">
      <div className="collection-head">
        <div>
          <p className="kicker">the pile</p>
          <h1>Collection</h1>
        </div>
        <p className="found">
          {found}
          <span>/{chuds.length}</span>
        </p>
      </div>
      {found === 0 && <p className="lede">Nothing yet. The locked slots are just squares with secrets.</p>}
      <ul className="grid">
        {chuds.map((chud) => {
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
                  {owned && isPremium(chud) && <span className="mini-premium">premium</span>}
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
