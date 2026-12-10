import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { applyPull, assetUrl, ownedCount, parseManifest, publicUrl, rollChud } from './logic'
import { loadSave, writeSave } from './storage'
import type { Chud, Counts } from './types'

const BOX = {
  idle: publicUrl('chud/box/box_closed_idle.jpg'),
  shake: publicUrl('chud/box/box_shaking.jpg'),
  burst: publicUrl('chud/box/box_open_burst.jpg'),
  empty: publicUrl('chud/box/box_empty_open.jpg'),
  opening: publicUrl('chud/box/web/box_opening.mp4'),
}

type Phase =
  | { kind: 'boot' }
  | { kind: 'error'; message: string }
  | { kind: 'home' }
  | { kind: 'opening'; fallback: boolean }
  | { kind: 'reveal'; chud: Chud; count: number; isNew: boolean; settled: boolean }
  | { kind: 'collection' }
  | { kind: 'watch'; chud: Chud; settled: boolean }

export default function App() {
  const [phase, setPhase] = useState<Phase>({ kind: 'boot' })
  const [chuds, setChuds] = useState<Chud[]>([])
  const [counts, setCounts] = useState<Counts>({})
  const [muted, setMuted] = useState(false)
  const [shakeFrame, setShakeFrame] = useState<'shake' | 'burst'>('shake')
  const videoRef = useRef<HTMLVideoElement>(null)
  const phaseRef = useRef(phase)
  const chudsRef = useRef(chuds)
  const countsRef = useRef(counts)
  const mutedRef = useRef(muted)
  const playToken = useRef(0)
  const openingSettled = useRef(false)
  const wantedSrc = useRef('')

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

    let cancel = false
    fetch(publicUrl('chud/manifest.json'))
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
        const message = error instanceof Error ? error.message : 'could not read the chud pack'
        setPhase({ kind: 'error', message })
      })
    return () => {
      cancel = true
    }
  }, [])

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
    if (video) video.muted = !mutedRef.current
  }

  function playClip(src: string) {
    const video = videoRef.current
    if (!video) return
    playToken.current += 1
    const token = playToken.current
    wantedSrc.current = new URL(src, window.location.href).href
    video.muted = mutedRef.current
    video.src = src
    video.load()
    const attempt = video.play()
    if (attempt) {
      attempt.catch(() => {
        if (token !== playToken.current) return
        if (phaseRef.current.kind === 'opening') {
          setPhase({ kind: 'opening', fallback: true })
        }
      })
    }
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
      })
    })
    playClip(assetUrl(chud.videoWeb))
  }

  function onVideoEnded() {
    const current = phaseRef.current
    if (current.kind === 'opening') {
      finishOpening()
      return
    }
    if (current.kind === 'reveal') {
      setPhase({ ...current, settled: true })
    }
    if (current.kind === 'watch') {
      setPhase({ ...current, settled: true })
    }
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
    if (current.kind === 'reveal') setPhase({ ...current, settled: true })
    if (current.kind === 'watch') setPhase({ ...current, settled: true })
  }

  function openBox() {
    openingSettled.current = false
    flushSync(() => {
      setPhase({ kind: 'opening', fallback: false })
    })
    playClip(BOX.opening)
  }

  function replay(chud: Chud) {
    const current = phaseRef.current
    if (current.kind === 'reveal') setPhase({ ...current, settled: false })
    if (current.kind === 'watch') setPhase({ ...current, settled: false })
    playClip(assetUrl(chud.videoWeb))
  }

  function watch(chud: Chud) {
    flushSync(() => {
      setPhase({ kind: 'watch', chud, settled: false })
    })
    playClip(assetUrl(chud.videoWeb))
  }

  function resetCollection() {
    const ok = window.confirm('Clear every chud from this browser? The box stays. The collection goes.')
    if (!ok) return
    persist({}, mutedRef.current)
  }

  const found = ownedCount(chuds, counts)
  const showVideo =
    (phase.kind === 'opening' && !phase.fallback) ||
    phase.kind === 'reveal' ||
    phase.kind === 'watch'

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
            setPhase({ kind: 'collection' })
          }}
          aria-label="Open collection"
          disabled={phase.kind === 'boot' || phase.kind === 'error'}
        >
          <AlbumIcon />
          <span className="count-pip">{found}</span>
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
            <p className="kicker">the box is empty</p>
            <h1>No chuds loaded.</h1>
            <p>{phase.message}</p>
            <p>Drop the asset pack at <code>public/chud</code> so <code>manifest.json</code> is served from <code>{publicUrl('chud/manifest.json')}</code>.</p>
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
              <span> · all {chuds.length} are in the pool</span>
            </p>
          </section>
        )}

        {phase.kind === 'opening' && (
          <section className="play-screen">
            <p className="kicker">hands off, it's happening</p>
            <h1>Opening…</h1>
            {phase.fallback && (
              <div className="frame">
                <img src={shakeFrame === 'shake' ? BOX.shake : BOX.burst} alt="" />
              </div>
            )}
          </section>
        )}

        {(phase.kind === 'reveal' || phase.kind === 'watch') && (
          <section className="play-screen">
            <p className="kicker">{phase.kind === 'watch' ? 'from the pile' : phase.settled ? 'say hello' : 'fresh out of the box'}</p>
            {phase.settled && phase.kind === 'reveal' && (
              <RevealCopy chud={phase.chud} count={phase.count} isNew={phase.isNew} />
            )}
            {phase.settled && phase.kind === 'watch' && (
              <h1>
                {phase.chud.name}
                {phase.chud.tier === 'premium' && <em className="premium-badge">premium</em>}
              </h1>
            )}
          </section>
        )}

        <div className={showVideo ? 'frame live' : 'frame parked'} aria-hidden={!showVideo}>
          <video
            ref={videoRef}
            playsInline
            preload="auto"
            muted={muted}
            onEnded={onVideoEnded}
            onError={onVideoError}
          />
        </div>

        {phase.kind === 'reveal' && phase.settled && (
          <div className="actions">
            <button className="primary" type="button" onClick={() => replay(phase.chud)}>
              Replay
            </button>
            <button className="secondary" type="button" onClick={openBox}>
              Open another
            </button>
          </div>
        )}

        {phase.kind === 'watch' && phase.settled && (
          <div className="actions">
            <button className="primary" type="button" onClick={() => replay(phase.chud)}>
              Replay
            </button>
            <button className="secondary" type="button" onClick={() => setPhase({ kind: 'collection' })}>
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
    </div>
  )
}

function RevealCopy({ chud, count, isNew }: { chud: Chud; count: number; isNew: boolean }) {
  return (
    <div className="reveal-copy">
      <h1>
        {chud.name}
        {chud.tier === 'premium' && <em className="premium-badge">premium</em>}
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
                className={owned ? 'slot owned' : 'slot locked'}
                onClick={() => owned && onWatch(chud)}
                disabled={!owned}
                aria-label={owned ? `Replay ${chud.name}` : `${chud.name} is still locked`}
              >
                <span className="thumb">
                  {owned ? <img src={assetUrl(chud.thumbnail)} alt="" /> : <span className="mystery">?</span>}
                  {owned && count > 1 && <span className="dup-pip">×{count}</span>}
                  {owned && chud.tier === 'premium' && <span className="mini-premium">premium</span>}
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
