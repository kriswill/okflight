// Canvas-texture card faces: the whole face (rounded rect, border, title,
// description) drawn in 2D and mapped onto the card's front plane — the same
// approach as the graph's sprite labels (graph/labels.ts), so no SDF/troika
// dependency and crisp text under the orthographic camera. e2e-verified
// only: happy-dom has no real 2D text metrics.
import * as THREE from "three";
import { relLuminance } from "../color";
import type { CardFlow } from "./cardLayout";
import { wrapLines } from "./cardText";

/** Readable ink for a #rrggbb background by WCAG relative luminance. */
export function inkFor(hex: string): string {
  return relLuminance(hex) > 0.45 ? "#16181d" : "#f6f7f9";
}

/** A light color-burn pass of each sRGB ink over itself, at 22% strength. */
export function burnInk(hex: string): string {
  const color = new THREE.Color(hex).convertLinearToSRGB();
  const burn = (x: number) => 0.78 * x + 0.22 * (x > 0.5 ? 1 - (1 - x) / x : 0);
  color.setRGB(burn(color.r), burn(color.g), burn(color.b));
  return `#${color.getHexString(THREE.LinearSRGBColorSpace)}`;
}

export interface CardFaceOpts {
  title: string;
  /** Extra lines under the title (focus card only); "" skips. */
  desc: string;
  /** Card background — the type color (or the neutral for dir/root/more).
   *  Outline faces use it as the border color instead. */
  bg: string;
  w: number;
  h: number;
  /** Texture pixels per world unit (device pixel ratio, clamped). */
  dpr: number;
  /** Dimmed style for "+N more" chips. */
  muted?: boolean;
  /** Structural (dir/root) card: transparent body, `bg`-colored border,
   *  text in `ink` — reads as a waypoint, not a document. */
  outline?: boolean;
  focusFlow?: CardFlow;
  /** Text color for outline faces (the page ink; solid faces derive theirs
   *  from `bg` contrast). */
  ink?: string;
}

export interface ChipFaceOpts {
  /** Cards hidden past this band edge. */
  count: number;
  /** Pointing direction of the chevron, radians (0 = +x, canvas y-down). */
  angle: number;
  bg: string;
  ink: string;
  w: number;
  h: number;
  dpr: number;
}

/** Overflow indicator face: a transparent plane with a chevron and
 *  the hidden-card count — "more cards live past this edge of the window". */
export function makeChipFace(o: ChipFaceOpts): THREE.CanvasTexture {
  const s = 2 * o.dpr;
  const W = Math.round(o.w * s);
  const H = Math.round(o.h * s);
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;

  // Keep the full plane pickable, but only paint the count and an open
  // chevron. A page-colored keyline separates them from crossing links.
  ctx.scale(s, s);
  ctx.translate(W / (2 * s), H / (2 * s));
  ctx.font = "500 14px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = ctx.lineCap = "round";
  const label = String(o.count);
  const side = Math.cos(o.angle) > 0.5 ? 1 : -1;
  const textX = -side * 7;
  const textW = Math.min(42, ctx.measureText(label).width);
  ctx.strokeStyle = o.bg;
  ctx.lineWidth = 3;
  ctx.strokeText(label, textX, 0.5, 42);
  ctx.fillStyle = o.ink;
  ctx.globalAlpha = 0.72;
  ctx.fillText(label, textX, 0.5, 42);
  ctx.translate(side * (textW / 2 + 3), 0);
  ctx.rotate(o.angle);
  ctx.beginPath();
  ctx.moveTo(-2, -4);
  ctx.lineTo(2, 0);
  ctx.lineTo(-2, 4);
  ctx.globalAlpha = 1;
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.globalAlpha = 0.72;
  ctx.strokeStyle = o.ink;
  ctx.lineWidth = 1.6;
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export const CARD_RADIUS = 10;

export function makeCardFace(o: CardFaceOpts): THREE.CanvasTexture {
  const s = 2 * o.dpr; // supersample: 2 texture px per world px per dpr
  const W = Math.round(o.w * s);
  const H = Math.round(o.h * s);
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  const ink = o.outline ? (o.ink ?? inkFor(o.bg)) : inkFor(o.bg);
  const lightFocus = o.outline && o.focusFlow && relLuminance(ink) < 0.45;
  const r = CARD_RADIUS * s;

  if (o.outline) {
    // Transparent body (the canvas stays clear) with a faint tint so the
    // border color registers as the card's identity at a glance.
    const lw = 2 * s;
    ctx.beginPath();
    ctx.roundRect(lw / 2 + 1, lw / 2 + 1, W - lw - 2, H - lw - 2, r - lw / 2);
    ctx.fillStyle = o.bg;
    ctx.globalAlpha = 0.08;
    ctx.fill();
    ctx.globalAlpha = 1;
    const border = o.focusFlow ? `color-mix(in srgb, ${o.bg} 70%, ${ink})` : o.bg;
    if (o.focusFlow && !lightFocus) {
      // A shallow elliptical wash on the two edges without connectors.
      ctx.save();
      ctx.clip();
      ctx.translate(W / 2, H / 2);
      const horizontal = o.focusFlow === "h";
      if (!horizontal) ctx.rotate(Math.PI / 2);
      const half = (horizontal ? H : W) / 2;
      const depth = 16 * s;
      ctx.scale((horizontal ? W : H) / 2, depth);
      ctx.globalAlpha = 0.72;
      for (const sign of [-1, 1]) {
        const y = (sign * half) / depth;
        const glow = ctx.createRadialGradient(0, y, 0, 0, y, 1);
        glow.addColorStop(0.2, border);
        glow.addColorStop(0.6, `color-mix(in srgb, ${o.bg} 38%, transparent)`);
        glow.addColorStop(1, "transparent");
        ctx.fillStyle = glow;
        ctx.fillRect(-1, y - 1, 2, 2);
      }
      ctx.restore();
    }
    ctx.strokeStyle = border;
    ctx.lineWidth = lw;
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.roundRect(1, 1, W - 2, H - 2, r);
    ctx.fillStyle = o.bg;
    ctx.globalAlpha = o.muted ? 0.55 : 1;
    ctx.fill();
    // Hairline border a step toward the ink color keeps edges defined where
    // neighboring cards share a hue.
    ctx.globalAlpha = o.muted ? 0.4 : 0.55;
    ctx.strokeStyle = ink;
    ctx.lineWidth = Math.max(1, s * 0.75);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  const padX = (o.focusFlow ? 16 : 12) * s;
  const titleSize = o.focusFlow ? 16 : 15;
  const maxW = W - padX * 2;
  const font = (px: number, weight: number) =>
    (ctx.font = `${weight} ${Math.round(px * s)}px ui-sans-serif, system-ui, -apple-system, sans-serif`);
  ctx.fillStyle = lightFocus ? "#181818" : ink;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  font(titleSize, 600);
  const titleLines = wrapLines(o.title, maxW, (t) => ctx.measureText(t).width, 2);
  font(12, 400);
  const descLines = o.desc ? wrapLines(o.desc, maxW, (t) => ctx.measureText(t).width, 2) : [];

  const titleLh = (titleSize + 4) * s;
  const descLh = 15 * s;
  const block = titleLines.length * titleLh + descLines.length * descLh + (descLines.length ? 4 * s : 0);
  let y = (H - block) / 2 + titleLh / 2;
  font(titleSize, 600);
  for (const line of titleLines) {
    ctx.fillText(line, W / 2, y);
    y += titleLh;
  }
  if (descLines.length) {
    y += 4 * s - (titleLh - descLh) / 2;
    font(12, 400);
    if (lightFocus) ctx.fillStyle = "#454545";
    else ctx.globalAlpha = 0.75;
    for (const line of descLines) {
      ctx.fillText(line, W / 2, y);
      y += descLh;
    }
    ctx.globalAlpha = 1;
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
