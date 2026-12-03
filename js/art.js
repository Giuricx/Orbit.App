/* ORBIT — decorative SVG artwork (reward placeholder). */

export function macbook() {
  return `<svg viewBox="0 0 240 160" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="MacBook reward illustration">
    <defs>
      <linearGradient id="screenFill" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#7c4ce8" stop-opacity=".62"/>
        <stop offset="55%" stop-color="#3a2170" stop-opacity=".6"/>
        <stop offset="100%" stop-color="#140f26" stop-opacity=".95"/>
      </linearGradient>
      <linearGradient id="lidEdge" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#565669"/>
        <stop offset="100%" stop-color="#22222c"/>
      </linearGradient>
      <linearGradient id="baseGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#454556"/>
        <stop offset="55%" stop-color="#2a2a36"/>
        <stop offset="100%" stop-color="#141419"/>
      </linearGradient>
    </defs>

    <ellipse cx="120" cy="146" rx="90" ry="6.5" fill="#000" opacity=".5"/>

    <rect x="54" y="14" width="132" height="90" rx="8.5" fill="url(#lidEdge)"/>
    <rect x="58" y="18" width="124" height="82" rx="5" fill="#07070b"/>
    <rect x="61" y="21" width="118" height="76" rx="3.5" fill="url(#screenFill)"/>

    <ellipse cx="120" cy="59" rx="35" ry="14.5" transform="rotate(-23 120 59)" stroke="#d7c9ff" stroke-opacity=".5" stroke-width="1.1"/>
    <ellipse cx="120" cy="59" rx="24" ry="9.5" transform="rotate(-23 120 59)" stroke="#a78bfa" stroke-opacity=".3" stroke-width="0.9"/>
    <circle cx="120" cy="59" r="4.6" fill="#efe8ff"/>
    <circle cx="120" cy="59" r="9" fill="#c4b5fd" opacity=".16"/>
    <circle cx="148" cy="45" r="2.1" fill="#ddd1ff"/>

    <path d="M40 106h160l12.4 16.6a3 3 0 0 1-2.6 4.6H30.2a3 3 0 0 1-2.6-4.6L40 106Z" fill="url(#baseGrad)"/>
    <path d="M40 106h160" stroke="#6a6a80" stroke-opacity=".45" stroke-width="1"/>
    <path d="M108 112h24" stroke="#0a0a0e" stroke-width="3.2" stroke-linecap="round" opacity=".8"/>
  </svg>`;
}

export function orbitMark() {
  return `<svg viewBox="0 0 100 100" fill="none" aria-hidden="true">
    <circle cx="50" cy="50" r="4" fill="#d7c9ff"/>
    <ellipse cx="50" cy="50" rx="40" ry="16" transform="rotate(-24 50 50)" stroke="#a78bfa" stroke-opacity=".35" stroke-width="1.2"/>
    <circle cx="86" cy="30" r="2" fill="#c4b5fd" opacity=".7"/>
  </svg>`;
}
