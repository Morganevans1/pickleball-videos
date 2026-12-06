// Small line icons for the command card and resource bar, as inline SVG (24×24 grid).

const svg = (body: string, extra = "") =>
  `<svg viewBox="0 0 24 24" width="100%" height="100%" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" ${extra}>${body}</svg>`;

export const ICONS: Record<string, string> = {
  move: svg(`<path d="M7 4c2 0 3 2 3 5v3l5 2c2 .8 3 2 3 4H6c-1 0-2-1-2-2V7c0-2 1-3 3-3z"/><path d="M4 16h14"/>`),
  stop: svg(`<rect x="6" y="6" width="12" height="12" rx="1.5"/>`),
  attack: svg(`<path d="M5 19l9-9"/><path d="M14 10l4.5-4.5L19 5l-.5 2.5L14 12"/><path d="M4 16l4 4"/><path d="M3.5 20.5l2-2"/>`),
  patrol: svg(`<path d="M5 9h11l-3-3"/><path d="M19 15H8l3 3"/>`),
  hold: svg(`<path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z"/><path d="M12 7v10"/>`),
  gather: svg(`<path d="M4 9c4-5 10-6 16-3-4 0-8 2-11 5"/><path d="M11 9l-6 11"/>`),
  return: svg(`<path d="M7 9c0-2 2-3 5-3s5 1 5 3l1 9c0 1-1 2-2 2H8c-1 0-2-1-2-2z"/><path d="M10 6l-1-2h6l-1 2"/><path d="M12 11v6M9.5 14.5L12 17l2.5-2.5"/>`),
  repair: svg(`<path d="M14 4l6 6-2 2-6-6z"/><path d="M13 7l-9 9 4 4 9-9"/>`),
  build: svg(`<path d="M4 20V10l8-6 8 6v10z"/><path d="M9 20v-6h6v6"/>`),
  build2: svg(`<path d="M3 20h18"/><path d="M6 20V8h4v12"/><path d="M14 20v-8h4v8"/><path d="M5 8l3-4 3 4"/><path d="M13 12l3-3 3 3"/>`),
  back: svg(`<path d="M10 6l-6 6 6 6"/><path d="M4 12h12c2 0 4 2 4 4"/>`),
  box: svg(`<path d="M4 8V5c0-.6.4-1 1-1h3M12 4h0M16 4h3c.6 0 1 .4 1 1v3M20 12h0M20 16v3c0 .6-.4 1-1 1h-3M12 20h0M8 20H5c-.6 0-1-.4-1-1v-3M4 12h0"/>`),
  alert: svg(`<path d="M12 3l10 17H2z"/><path d="M12 10v4.5"/><path d="M12 17.5h0"/>`),
  army: svg(`<path d="M4 4l10 10M4 4h3l9 9M4 4v3l9 9"/><path d="M20 4L10 14M20 4h-3l-9 9M20 4v3l-9 9"/><path d="M13 16l4 4M11 16l-4 4M16 13l2 2M8 13l-2 2"/>`),
  cancel: svg(`<path d="M6 6l12 12M18 6L6 18"/>`),
  rally: svg(`<path d="M6 21V4"/><path d="M6 5h11l-3 4 3 4H6"/>`),
  arrows: svg(`<path d="M4 20L18 6"/><path d="M13 5h6v6"/><path d="M4 16l4 4M7 13l4 4"/>`),
  blades: svg(`<path d="M6 18L17 7l1-3-3 1L4 16"/><path d="M3 15l6 6"/><path d="M19 13l2 2M17 17l2 1M20 10h2"/>`),
  armor: svg(`<path d="M8 4h8l4 4-3 2v10H7V10L4 8z"/><path d="M9 9h6M9 13h6M9 17h6"/>`),
  gold: svg(`<ellipse cx="12" cy="8" rx="7" ry="3"/><path d="M5 8v4c0 1.7 3 3 7 3s7-1.3 7-3V8"/><path d="M5 12v4c0 1.7 3 3 7 3s7-1.3 7-3v-4"/>`, `stroke="#f2c246"`),
  wood: svg(`<ellipse cx="7" cy="14" rx="3" ry="4"/><path d="M7 10h11c1.5 0 3 1.8 3 4s-1.5 4-3 4H7"/><circle cx="7" cy="14" r="1"/>`, `stroke="#c99a5c"`),
  food: svg(`<path d="M12 21V8"/><path d="M12 8c-3 0-4-2-4-4 3 0 4 2 4 4zM12 8c3 0 4-2 4-4-3 0-4 2-4 4z"/><path d="M12 13c-3 0-4-2-4-4 3 0 4 2 4 4zM12 13c3 0 4-2 4-4-3 0-4 2-4 4z"/><path d="M12 18c-3 0-4-2-4-4 3 0 4 2 4 4zM12 18c3 0 4-2 4-4-3 0-4 2-4 4z"/>`, `stroke="#9cc46a"`),
  clock: svg(`<circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/>`),
  crown: svg(`<path d="M4 18h16l1-10-5 4-4-6-4 6-5-4z"/>`),
};
