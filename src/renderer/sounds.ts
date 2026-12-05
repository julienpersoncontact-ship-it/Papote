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

/**
 * Les navigateurs (surtout Safari sur iPhone) gardent le son coupé tant que l'utilisateur
 * n'a pas touché la page. Au premier toucher, on « débloque » le son avec un silence,
 * pour qu'un wizz reçu plus tard s'entende vraiment.
 */
export function unlockAudioOnFirstTouch(): void {
  const unlock = (): void => {
    try {
      const a = audio()
      void a.resume()
      const src = a.createBufferSource()
      src.buffer = a.createBuffer(1, 1, 22050)
      src.connect(a.destination)
      src.start(0)
      if (a.state === 'running') events.forEach((e) => window.removeEventListener(e, unlock, true))
    } catch {
      /* pas de son disponible */
    }
  }
  const events = ['pointerdown', 'touchend', 'keydown'] as const
  events.forEach((e) => window.addEventListener(e, unlock, true))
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
      case 'nudge': // vibreur qui grésille, dans des fréquences que les haut-parleurs de téléphone savent rendre
        for (let i = 0; i < 14; i++) {
          tone(i % 2 ? 330 : 415, i * 0.045, 0.05, 'square', 0.11)
          tone(i % 2 ? 660 : 830, i * 0.045, 0.04, 'sawtooth', 0.04)
        }
        break
    }
  } catch {
    /* audio unavailable */
  }
}
