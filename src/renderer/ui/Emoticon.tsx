import type { JSX } from 'react'

/** Papote's own emoticon drawings (inline SVG, 20×20 viewBox). */

// No shared gradient ids: a gradient defined in a hidden screen leaves the other faces empty.
const Face = ({ children, color = '#ffd23f' }: { children: JSX.Element | JSX.Element[]; color?: string }): JSX.Element => (
  <>
    <circle cx="10" cy="10" r="9" fill={color} stroke="#b37400" strokeWidth="0.8" />
    <path d="M3.2 12.5 A7.6 7.6 0 0 0 16.8 12.5 A9 9 0 0 1 3.2 12.5 Z" fill="#e09a00" opacity="0.35" />
    <ellipse cx="7.2" cy="5.6" rx="3.4" ry="2.2" fill="#fff7c2" opacity="0.7" />
    {children}
  </>
)

const eyes = <><ellipse cx="7" cy="8" rx="1.1" ry="1.6" fill="#3b2a00" /><ellipse cx="13" cy="8" rx="1.1" ry="1.6" fill="#3b2a00" /></>
const ink = { stroke: '#3b2a00', strokeWidth: 1.2, fill: 'none', strokeLinecap: 'round' as const }

const DRAW: Record<string, () => JSX.Element> = {
  smile: () => <Face>{eyes}<path d="M6 12.2 Q10 15.6 14 12.2" {...ink} /></Face>,
  grin: () => <Face>{eyes}<path d="M5.5 11.5 H14.5 Q14 16 10 16 Q6 16 5.5 11.5 Z" fill="#7a1f00" stroke="#3b2a00" strokeWidth="0.8" /><path d="M6.2 11.8 H13.8 V12.8 H6.2 Z" fill="#fff" /></Face>,
  wink: () => <Face><ellipse cx="7" cy="8" rx="1.1" ry="1.6" fill="#3b2a00" /><path d="M11.6 8.2 Q13 7 14.4 8.2" {...ink} /><path d="M6 12.2 Q10 15.6 14 12.2" {...ink} /></Face>,
  sad: () => <Face>{eyes}<path d="M6.3 14.6 Q10 11.6 13.7 14.6" {...ink} /></Face>,
  tongue: () => <Face>{eyes}<path d="M6 12.4 H14" {...ink} /><path d="M9 12.4 H12.4 V14.6 Q10.7 16.4 9 14.6 Z" fill="#ff6b8a" stroke="#a3203d" strokeWidth="0.6" /></Face>,
  surprised: () => <Face>{eyes}<ellipse cx="10" cy="13.5" rx="1.8" ry="2.2" fill="#7a1f00" /></Face>,
  cry: () => <Face>{eyes}<path d="M6.3 14.6 Q10 11.6 13.7 14.6" {...ink} /><path d="M6.4 10 Q5.6 12 6.4 13 Q7.2 12 6.4 10 Z" fill="#5fb7ff" /></Face>,
  angry: () => <Face color="#ff8a3d"><path d="M5.5 6 L8.5 7.5 M14.5 6 L11.5 7.5" {...ink} />{eyes}<path d="M6.3 14.6 Q10 12.4 13.7 14.6" {...ink} /></Face>,
  cool: () => <Face><path d="M4 7.5 H16 L15 10 Q13 11 11.2 9.6 L10 8.8 L8.8 9.6 Q7 11 5 10 Z" fill="#1d2b3a" /><path d="M6.5 13 Q10 15.4 13.5 13" {...ink} /></Face>,
  blush: () => <Face>{eyes}<circle cx="5.6" cy="11.2" r="1.5" fill="#ff8fa3" opacity="0.8" /><circle cx="14.4" cy="11.2" r="1.5" fill="#ff8fa3" opacity="0.8" /><path d="M7.5 13 Q10 14.4 12.5 13" {...ink} /></Face>,
  kiss: () => <Face>{eyes}<path d="M9 12 Q11.5 12.8 9.6 13.6 Q11.5 14.4 9 15.2" {...ink} /><path d="M14 13 q1.4 -1.6 2.6 0 q-1.2 1.6 -2.6 2.6 q-1.4 -1 -2.6 -2.6 q1.2 -1.6 2.6 0 Z" fill="#ff3b5c" transform="scale(0.8) translate(3 3)" /></Face>,
  heart: () => <path d="M10 17 C3 12 2 8.5 3.6 6 C5.2 3.6 8.4 3.8 10 6.4 C11.6 3.8 14.8 3.6 16.4 6 C18 8.5 17 12 10 17 Z" fill="#ff3b5c" stroke="#a3102d" strokeWidth="0.8" />,
  brokenheart: () => <path d="M10 17 C3 12 2 8.5 3.6 6 C5.2 3.6 8.4 3.8 10 6.4 L8.6 9 L11 11 L9.4 13.6 L10.4 17 Z M10.6 17 L11.6 13.6 L13 11 L11 9 L10.6 6.2 C12.2 3.8 14.8 3.6 16.4 6 C18 8.5 17 12 10.6 17 Z" fill="#c22545" stroke="#6e0b1f" strokeWidth="0.6" />,
  thumbsup: () => <path d="M4 9 H7 V17 H4 Z M8 9 L10.5 3.5 Q12.6 3.6 12 7 L11.6 8.5 H15.4 Q17 8.7 16.6 10.4 L15.4 15.6 Q15 17 13.6 17 H8 Z" fill="#ffc94a" stroke="#9a6400" strokeWidth="0.8" strokeLinejoin="round" />,
  thumbsdown: () => <path d="M4 11 H7 V3 H4 Z M8 11 L10.5 16.5 Q12.6 16.4 12 13 L11.6 11.5 H15.4 Q17 11.3 16.6 9.6 L15.4 4.4 Q15 3 13.6 3 H8 Z" fill="#ffc94a" stroke="#9a6400" strokeWidth="0.8" strokeLinejoin="round" />,
  star: () => <path d="M10 1.8 L12.4 7.2 L18.2 7.6 L13.7 11.3 L15.2 17 L10 13.9 L4.8 17 L6.3 11.3 L1.8 7.6 L7.6 7.2 Z" fill="#ffd700" stroke="#b38f00" strokeWidth="0.8" strokeLinejoin="round" />,
  moon: () => <path d="M13.5 2.5 A8 8 0 1 0 17.5 14 A6.5 6.5 0 1 1 13.5 2.5 Z" fill="#ffe27a" stroke="#b38f00" strokeWidth="0.8" />,
  sun: () => <g><g stroke="#ff9f1a" strokeWidth="1.6" strokeLinecap="round">{[0, 45, 90, 135, 180, 225, 270, 315].map((a) => <line key={a} x1="10" y1="1.5" x2="10" y2="4" transform={`rotate(${a} 10 10)`} />)}</g><circle cx="10" cy="10" r="4.6" fill="#ffd23f" stroke="#e08a00" strokeWidth="0.8" /></g>,
  flower: () => <g>{[0, 72, 144, 216, 288].map((a) => <ellipse key={a} cx="10" cy="5.2" rx="2.6" ry="3.6" fill="#ff7eb6" stroke="#c23f7e" strokeWidth="0.6" transform={`rotate(${a} 10 10)`} />)}<circle cx="10" cy="10" r="2.4" fill="#ffd23f" stroke="#b37400" strokeWidth="0.6" /></g>,
  cake: () => <g><rect x="3.5" y="9" width="13" height="7.5" rx="1" fill="#f6c28b" stroke="#8a5223" strokeWidth="0.8" /><path d="M3.5 11 Q5.6 12.6 7.7 11 Q9.9 12.6 12 11 Q14.2 12.6 16.5 11 V9 H3.5 Z" fill="#ff8fc7" /><rect x="9.3" y="4.5" width="1.4" height="4.5" fill="#5fb7ff" /><path d="M10 2 Q11.2 3.6 10 4.6 Q8.8 3.6 10 2 Z" fill="#ff9f1a" /></g>,
  gift: () => <g><rect x="3" y="8" width="14" height="9" fill="#e8394d" stroke="#8a1222" strokeWidth="0.8" /><rect x="2.5" y="6" width="15" height="3" fill="#ff5468" stroke="#8a1222" strokeWidth="0.8" /><rect x="9" y="6" width="2" height="11" fill="#ffd23f" /><path d="M10 6 Q6 2 5.6 4.6 Q5.6 6 10 6 Q14.4 6 14.4 4.6 Q14 2 10 6 Z" fill="#ffd23f" stroke="#b38f00" strokeWidth="0.6" /></g>,
  coffee: () => <g><path d="M4 7.5 H14 V14 Q14 17 11 17 H7 Q4 17 4 14 Z" fill="#fff" stroke="#6b4a2b" strokeWidth="0.9" /><path d="M14 9 Q17.5 9 17 12 Q16.5 14 14 13.6" fill="none" stroke="#6b4a2b" strokeWidth="0.9" /><rect x="4.6" y="8.1" width="8.8" height="1.6" fill="#7b4a1e" /><path d="M7.5 2.5 Q6.5 4 7.5 5.5 M10.5 2.5 Q9.5 4 10.5 5.5" stroke="#999" strokeWidth="0.8" fill="none" /></g>
}

export function Emoticon({ id, code, size = 19 }: { id: string; code?: string; size?: number }): JSX.Element {
  const draw = DRAW[id]
  if (!draw) return <span>{code}</span>
  return (
    <svg className="emoticon" width={size} height={size} viewBox="0 0 20 20" role="img" aria-label={code ?? id}>
      <title>{code ?? id}</title>
      {draw()}
    </svg>
  )
}
