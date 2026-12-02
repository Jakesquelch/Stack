// The table's sounds: real card and chip recordings from Kenney's "Casino Audio" pack
// (CC0 public domain, in public/sounds), converted from .ogg to .mp3 so Safari plays them too. Each moment has a few takes, picked at random so repeats
// don't sound mechanical, and its own volume.
// Browsers only allow sound after someone has clicked the page; clicking Sit down (or any button) does that.

const MUTE_KEY = 'stack.online.muted'

export type SoundName = 'tick' | 'win' | 'chips' | 'check' | 'fold' | 'press'

const SOUNDS: Record<SoundName, { files: string[]; volume: number }> = {
  tick: { files: ['chips-collide-1'], volume: 0.5 },
  chips: { files: ['chips-stack-6'], volume: 0.55 },
  win: { files: ['chips-handle-6'], volume: 0.7 },
  check: { files: ['chip-lay-3'], volume: 0.45 },
  fold: { files: ['card-shove-4'], volume: 0.4 },
  press: { files: ['chip-lay-3'], volume: 0.15 },
}

let context: AudioContext | null = null
const buffers = new Map<string, Promise<AudioBuffer | null>>()

function audio(): AudioContext | null {
  try {
    context ??= new AudioContext()
    if (context.state === 'suspended') void context.resume()
    return context
  } catch {
    return null
  }
}

function load(ctx: AudioContext, file: string): Promise<AudioBuffer | null> {
  let buffer = buffers.get(file)
  if (!buffer) {
    buffer = fetch(`/sounds/${file}.mp3`)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.statusText))))
      .then((data) => ctx.decodeAudioData(data))
      // if a recording can't be loaded, that sound just stays quiet
      .catch(() => null)
    buffers.set(file, buffer)
  }
  return buffer
}

/** Call from a click so later sounds are allowed. Also starts loading the recordings */
export function unlockSound() {
  const ctx = audio()
  if (!ctx) return
  for (const { files } of Object.values(SOUNDS)) for (const f of files) void load(ctx, f)
}

export function isMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1'
  } catch {
    return false
  }
}

export function setMuted(muted: boolean) {
  try {
    localStorage.setItem(MUTE_KEY, muted ? '1' : '0')
  } catch {
    // private mode: just don't remember it
  }
}

export function play(name: SoundName) {
  if (isMuted()) return
  const ctx = audio()
  if (!ctx || ctx.state !== 'running') return
  const { files, volume } = SOUNDS[name]
  const file = files[Math.floor(Math.random() * files.length)]
  void load(ctx, file).then((buffer) => {
    if (!buffer) return
    const source = ctx.createBufferSource()
    source.buffer = buffer
    // a touch of pitch variation so the same take doesn't repeat exactly
    source.playbackRate.value = 0.95 + Math.random() * 0.1
    const gain = ctx.createGain()
    gain.gain.value = volume
    source.connect(gain).connect(ctx.destination)
    source.start()
  })
}
