// Where the visible agent pointer should go (T-43). Pure maths, no OS calls, so the same numbers are tested on every platform.
//
// Three coordinate spaces meet here, and mixing them up puts the pointer on the wrong spot on Retina or a second display:
//  - picture pixels: what the agent sees and clicks in. The picture is the window shrunk to at most SHOT_WIDTH pixels wide.
//  - screen points: the desktop in logical points, origin top-left of the primary display, y down (what CGWindowList and the window
//    list the backend returns use). A second display sits at a positive or negative offset in this same space.
//  - AppKit points: the same desktop with the origin at the BOTTOM-left of the primary display. Only the shell converts to this.
// `scale` is screen points per picture pixel (the backend measures the real picture, so a 2x Retina capture that was shrunk to 1280
// still gives the right number: window width in points divided by the picture's width in pixels).
export interface Rect { x: number; y: number; w: number; h: number }
/** The size of the picture the agent was given, and how many screen points one of its pixels covers. */
export interface Shot { width: number; height: number; scale: number }

/** The picture's geometry from what the backend measured. Height follows the window's own shape. */
export function shotOf(win: Rect, width: number, scale: number): Shot {
  const s = scale > 0 && Number.isFinite(scale) ? scale : 1;
  return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(win.h / s)), scale: s };
}

/** A picture pixel to a screen point, or null when the pixel is outside the picture (a stale or wrong number is never drawn). */
export function pictureToScreen(win: Rect, shot: Shot, px: number, py: number): { x: number; y: number } | null {
  if (![px, py].every(Number.isFinite) || px < 0 || py < 0 || px > shot.width || py > shot.height) return null;
  const x = win.x + px * shot.scale, y = win.y + py * shot.scale;
  return { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
}

/** The way back: a screen point to a picture pixel, null when it is outside the window. */
export function screenToPicture(win: Rect, shot: Shot, sx: number, sy: number): { x: number; y: number } | null {
  if (sx < win.x || sy < win.y || sx > win.x + win.w || sy > win.y + win.h) return null;
  return { x: Math.round(((sx - win.x) / shot.scale) * 10) / 10, y: Math.round(((sy - win.y) / shot.scale) * 10) / 10 };
}

/** One short line for the pointer's label: a verb and, when known, what is under it. Page and app text is data: cut to one short line. */
export function intentLabel(verb: string, name?: string | null): string {
  const clean = (name ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  const short = clean.length > 24 ? `${clean.slice(0, 23)}…` : clean;
  return short ? `${verb} ${short}` : verb;
}
