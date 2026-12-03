/* ORBIT — inline stroke icon set. */

const P = {
  dashboard: '<rect x="3" y="3" width="7.5" height="7.5" rx="1.8"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.8"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.8"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.8"/>',
  target: '<circle cx="12" cy="12" r="8.8"/><circle cx="12" cy="12" r="4.8"/><circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none"/>',
  chart: '<path d="M3.5 20.5h17"/><rect x="5" y="11" width="3.6" height="7" rx="1"/><rect x="10.2" y="5.5" width="3.6" height="12.5" rx="1"/><rect x="15.4" y="8.5" width="3.6" height="9.5" rx="1"/>',
  award: '<circle cx="12" cy="9" r="5.2"/><path d="M8.4 13.4 7 21l5-2.6L17 21l-1.4-7.6"/>',
  gift: '<rect x="3.4" y="9" width="17.2" height="11.5" rx="2"/><path d="M3.4 13.5h17.2M12 9v11.5"/><path d="M12 9S10.8 4.5 8.4 4.5a2.25 2.25 0 0 0 0 4.5H12Zm0 0s1.2-4.5 3.6-4.5a2.25 2.25 0 0 1 0 4.5H12Z"/>',
  settings: '<path d="M4 7h9M18 7h2M4 17h4M13 17h7"/><circle cx="15.5" cy="7" r="2.2"/><circle cx="10" cy="17" r="2.2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.4"/><path d="m19.8 19.8-4.5-4.5"/>',
  check: '<path d="M4.8 12.6 9.6 17.4 19.4 6.8"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  arrowRight: '<path d="M4 12h14.5M13 6l6 6-6 6"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="16" rx="2.2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  download: '<path d="M12 3.5v11M7.5 10.5 12 15l4.5-4.5"/><path d="M4 17v2.4A1.6 1.6 0 0 0 5.6 21h12.8a1.6 1.6 0 0 0 1.6-1.6V17"/>',
  upload: '<path d="M12 15.5v-11M7.5 8.5 12 4l4.5 4.5"/><path d="M4 17v2.4A1.6 1.6 0 0 0 5.6 21h12.8a1.6 1.6 0 0 0 1.6-1.6V17"/>',
  trash: '<path d="M4 7h16M9.5 7V4.8h5V7M6.5 7l.9 13.2h9.2L17.5 7"/><path d="M10.5 11v5.6M13.5 11v5.6"/>',
  edit: '<path d="M4 20h4l10.4-10.4a2.1 2.1 0 0 0-3-3L5 17v3Z"/><path d="m14.4 6.6 3 3"/>',
  play: '<path d="M8.5 5.4 18.2 12 8.5 18.6Z"/>',
  eye: '<path d="M2.6 12S6.1 5.6 12 5.6 21.4 12 21.4 12 17.9 18.4 12 18.4 2.6 12 2.6 12Z"/><circle cx="12" cy="12" r="2.9"/>',
  sparkle: '<path d="M12 3.4 13.9 9l5.6 1.9-5.6 1.9L12 18.5l-1.9-5.7L4.5 10.9 10.1 9 12 3.4Z"/>',
  lock: '<rect x="4.8" y="10.4" width="14.4" height="10.1" rx="2.2"/><path d="M8.2 10.4V7.8a3.8 3.8 0 0 1 7.6 0v2.6"/>',
  trophy: '<path d="M8 4h8v6a4 4 0 0 1-8 0V4Z"/><path d="M8 5.4H5.2v1.9A3.3 3.3 0 0 0 8.4 10.5M16 5.4h2.8v1.9a3.3 3.3 0 0 1-3.2 3.2"/><path d="M12 14v3.4M8.8 20.5h6.4M9.8 17.4h4.4"/>',
  clock: '<circle cx="12" cy="12" r="8.6"/><path d="M12 6.8v5.4l3.4 2"/>',
  orbit: '<circle cx="12" cy="12" r="2.5"/><ellipse cx="12" cy="12" rx="9.2" ry="4.4" transform="rotate(-26 12 12)"/><circle cx="19.2" cy="7.6" r="1.4" fill="currentColor" stroke="none"/>',
  flame: '<path d="M12 21c3.6 0 6-2.4 6-5.6 0-4.4-4.2-5.9-4.2-9.4 0 0-2.6 1.2-2.6 4.3 0 1.6.9 2.4.9 3.6 0 1.1-.8 1.9-1.8 1.9-1.2 0-2-1-2-2.4 0-.9.3-1.6.7-2.3C7.4 12 6 13.7 6 15.6 6 18.7 8.4 21 12 21Z"/>',
  graduation: '<path d="M2.6 8.6 12 4.6l9.4 4-9.4 4-9.4-4Z"/><path d="M6.6 10.7v4.8c0 1.5 2.4 2.7 5.4 2.7s5.4-1.2 5.4-2.7v-4.8"/><path d="M21.4 8.6v5.2"/>',
  bolt: '<path d="M13.2 2.6 5 13.4h5.6L9.8 21.4 18.6 10h-6l.6-7.4Z"/>',
  cube: '<path d="M12 3 20 7.4v9.2L12 21l-8-4.4V7.4L12 3Z"/><path d="M4 7.4 12 12l8-4.6M12 12v9"/>',
  book: '<path d="M4.5 4.5h11a3 3 0 0 1 3 3v12h-11a3 3 0 0 1-3-3v-12Z"/><path d="M7.5 4.5v15"/><path d="M11 9h5M11 12.5h5"/>',
  compass: '<circle cx="12" cy="12" r="8.8"/><path d="m15.6 8.4-2 5.2-5.2 2 2-5.2 5.2-2Z"/>',
  shield: '<path d="M12 3 19.4 6v5.6c0 4.4-3.1 7.6-7.4 9.4-4.3-1.8-7.4-5-7.4-9.4V6L12 3Z"/><path d="m9.2 11.9 2.2 2.2 3.5-3.7"/>',
  info: '<circle cx="12" cy="12" r="8.8"/><path d="M12 11v5.5M12 8.1v.1"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20 4v4.6h-4.6"/>',
  chevronRight: '<path d="m9 5 7 7-7 7"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3.6 6h.1M3.6 12h.1M3.6 18h.1"/>',
  grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.6"/>',
};

export function icon(name, cls = '') {
  const body = P[name] || P.info;
  return `<span class="ico ${cls}" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${body}</svg></span>`;
}
