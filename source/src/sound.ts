/**
 * The app's own small sounds: the pop when the box is tapped, a tick on buttons, and a short
 * tune when a chud's name comes up. They are made in the browser, so there is nothing to download.
 * The chuds' voices are in their clips, not here.
 */
export type SoundName = 'tick' | 'tap' | 'shine' | 'repeat' | 'fresh' | 'rare' | 'complete'

type Tone = {
  /** Seconds after the sound starts. */
  at: number
  freq: number
  /** Slide to this pitch by the end of the note. */
  to?: number
  dur: number
  wave?: OscillatorType
  gain?: number
}

const C5 = 523.25
const E5 = 659.25
const G5 = 783.99
const B5 = 987.77
const C6 = 1046.5
const E6 = 1318.51
const G6 = 1567.98

const SOUNDS: Record<SoundName, Tone[]> = {
  tick: [{ at: 0, freq: 1200, to: 900, dur: 0.035, gain: 0.1 }],
  tap: [
    { at: 0, freq: 240, to: 720, dur: 0.1, wave: 'sine', gain: 0.32 },
    { at: 0.02, freq: 480, to: 1440, dur: 0.07, gain: 0.08 },
  ],
  // Quiet on purpose. It plays under the box-opening video when the roll is rare.
  shine: [
    { at: 0, freq: 659.25, to: 1318.51, dur: 1.15, wave: 'sine', gain: 0.05 },
    { at: 0.06, freq: 987.77, to: 1760, dur: 1.05, wave: 'sine', gain: 0.028 },
    { at: 0.5, freq: 1567.98, dur: 0.6, wave: 'triangle', gain: 0.032 },
  ],
  repeat: [
    { at: 0, freq: 440, dur: 0.09, gain: 0.16 },
    { at: 0.09, freq: 349.23, dur: 0.16, gain: 0.14 },
  ],
  fresh: [
    { at: 0, freq: E5, dur: 0.1, gain: 0.2 },
    { at: 0.1, freq: B5, dur: 0.26, gain: 0.2 },
    { at: 0.1, freq: E6, dur: 0.26, wave: 'sine', gain: 0.07 },
  ],
  rare: [
    { at: 0, freq: C5, dur: 0.09, gain: 0.2 },
    { at: 0.08, freq: E5, dur: 0.09, gain: 0.2 },
    { at: 0.16, freq: G5, dur: 0.09, gain: 0.2 },
    { at: 0.24, freq: C6, dur: 0.09, gain: 0.2 },
    { at: 0.32, freq: E6, dur: 0.5, gain: 0.2 },
    { at: 0.32, freq: G6, dur: 0.5, wave: 'sine', gain: 0.1 },
    { at: 0.32, freq: C6, dur: 0.5, wave: 'sine', gain: 0.1 },
  ],
  complete: [
    { at: 0, freq: G5 / 2, dur: 0.14, wave: 'square', gain: 0.1 },
    { at: 0.14, freq: C5, dur: 0.14, wave: 'square', gain: 0.1 },
    { at: 0.28, freq: E5, dur: 0.14, wave: 'square', gain: 0.1 },
    { at: 0.42, freq: G5, dur: 0.3, wave: 'square', gain: 0.1 },
    { at: 0.76, freq: E5, dur: 0.12, wave: 'square', gain: 0.1 },
    { at: 0.9, freq: G5, dur: 0.12, wave: 'square', gain: 0.1 },
    { at: 1.04, freq: C6, dur: 0.9, wave: 'square', gain: 0.1 },
    { at: 1.04, freq: E5, dur: 0.9, gain: 0.14 },
    { at: 1.04, freq: G5, dur: 0.9, gain: 0.14 },
    { at: 1.04, freq: E6, dur: 0.9, wave: 'sine', gain: 0.08 },
  ],
}

let context: AudioContext | null = null
const playing = new Set<OscillatorNode>()

/** Stops the app's own tones. Used when a rare tease should not talk over the chud, or when sound is turned off. */
export function stopSounds() {
  for (const osc of playing) {
    try {
      osc.stop()
    } catch {
      // Already finished.
    }
  }
  playing.clear()
}

function audio(): AudioContext | null {
  if (context) return context
  const Maker =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Maker) return null
  try {
    context = new Maker()
  } catch {
    return null
  }
  return context
}

/**
 * Plays one of the app's sounds. Browsers only let sound start after a tap, so the first call
 * has to come from one (the box, or any button). Later calls can come from anywhere.
 */
export function playSound(name: SoundName) {
  const ctx = audio()
  if (!ctx) return
  if (ctx.state !== 'running') {
    ctx.resume().catch(() => {
      // The browser said no. The clips still have their sound.
    })
  }
  const start = ctx.currentTime + 0.02
  for (const tone of SOUNDS[name]) {
    const from = start + tone.at
    const until = from + tone.dur
    const osc = ctx.createOscillator()
    const level = ctx.createGain()
    osc.type = tone.wave ?? 'triangle'
    osc.frequency.setValueAtTime(tone.freq, from)
    if (tone.to !== undefined) osc.frequency.exponentialRampToValueAtTime(tone.to, until)
    level.gain.setValueAtTime(0.0001, from)
    level.gain.exponentialRampToValueAtTime(tone.gain ?? 0.2, from + 0.012)
    level.gain.exponentialRampToValueAtTime(0.0001, until)
    osc.connect(level)
    level.connect(ctx.destination)
    playing.add(osc)
    osc.onended = () => playing.delete(osc)
    osc.start(from)
    osc.stop(until + 0.03)
  }
}

/** A short buzz on phones that can do it (Android). iPhones have no way for a web page to buzz. */
export function buzz(pattern: number | number[]) {
  try {
    if (typeof navigator.vibrate === 'function') navigator.vibrate(pattern)
  } catch {
    // Not every browser allows it.
  }
}
