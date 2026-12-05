import type { JSX } from 'react'

/** Papote's mark: two overlapping speech bubbles. */
export function Logo({ size = 32 }: { size?: number }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id="lg-a" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#7fe0ff" />
          <stop offset="1" stopColor="#1a8fe0" />
        </linearGradient>
        <linearGradient id="lg-b" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffd07a" />
          <stop offset="1" stopColor="#ff8a1f" />
        </linearGradient>
      </defs>
      <path d="M8 10 H40 Q46 10 46 16 V34 Q46 40 40 40 H22 L12 48 L14 40 H8 Q2 40 2 34 V16 Q2 10 8 10 Z" fill="url(#lg-a)" stroke="#0b5f9e" strokeWidth="2" />
      <path d="M30 26 H56 Q62 26 62 32 V46 Q62 52 56 52 H52 L54 60 L44 52 H30 Q24 52 24 46 V32 Q24 26 30 26 Z" fill="url(#lg-b)" stroke="#b35400" strokeWidth="2" />
      <circle cx="36" cy="39" r="2.4" fill="#fff" /><circle cx="43" cy="39" r="2.4" fill="#fff" /><circle cx="50" cy="39" r="2.4" fill="#fff" />
    </svg>
  )
}
