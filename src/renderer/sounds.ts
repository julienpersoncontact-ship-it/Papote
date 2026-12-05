/** Original UI sounds, synthesised with WebAudio (no audio files shipped). */
export type SoundName = 'online' | 'message' | 'nudge'

let ctx: AudioContext | null = null
const audio = (): AudioContext => (ctx ??= new AudioContext())

function tone(freq: number, start: number, dur: number, type: OscillatorType = 'sine', gain = 0.18): void {
  const a = audio()
  const t = a.currentTime + start
  const osc = a.createOscillator()
  const g = a.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freq, t)
  g.gain.setValueAtTime(0, t)
  g.gain.linearRampToValueAtTime(gain, t + 0.015)
  g.gain.exponentialRampToValueAtTime(0.001, t + dur)
  osc.connect(g).connect(a.destination)
  osc.start(t)
  osc.stop(t + dur + 0.05)
}

export function playSound(name: SoundName): void {
  try {
    if (audio().state === 'suspended') void audio().resume()
    switch (name) {
      case 'online': // rising three-note chime
        tone(659, 0, 0.35)
        tone(880, 0.12, 0.35)
        tone(1175, 0.24, 0.5)
        break
      case 'message': // soft two-note bell
        tone(988, 0, 0.3, 'triangle')
        tone(1319, 0.1, 0.45, 'triangle')
        break
      case 'nudge': // buzzy rattle
        for (let i = 0; i < 8; i++) tone(i % 2 ? 140 : 175, i * 0.055, 0.06, 'square', 0.08)
        break
    }
  } catch {
    /* audio unavailable */
  }
}
