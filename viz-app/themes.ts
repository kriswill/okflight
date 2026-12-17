// Theme stops: light and dark. Each stop is a complete CSS property
// set applied inline on :root — inline wins over the prefers-color-scheme
// media block in the shell, so a chosen theme overrides the OS scheme. The
// shell's :root light/dark blocks (the un-picked defaults) are generated
// from the "light" and "dark" stops at build time — viz.ts imports THEMES —
// so they can never drift.
//
// The first 12 categorical slots (--s1..--s12, mapped by taxonomy.types order)
// were optimized per surface against the dataviz six checks and PASS all-pairs
// CVD separation (Machado protan/deutan ΔE ≥ 15 worst pair, target 12) with
// hue families frozen as identity anchors. Sub-3:1 contrast entries are the
// validator's documented relief case — node labels, legend text, and
// tooltips carry identity alongside color. Slots 13..SLOT_COUNT are derived
// at module load (extendSlots): evenly spaced OKLCH hues at the theme's `gen`
// lightness/chroma, alternating lightness so neighbours separate — stable per
// slot index, so a taxonomy of up to SLOT_COUNT types keeps fixed colors, but
// not CVD-validated like the curated dozen. `gen` also feeds viz-app/color.ts
// for types beyond every slot.

import { oklchToHex, type GenParams } from "./color";

/** Palette slots every theme ships (--s1..--s32): 12 curated + 20 derived. */
export const SLOT_COUNT = 32;
const CURATED = 12;

/** Fill --s13..--sSLOT_COUNT from the theme's generator params. Hues start
 *  off the curated anchors and step 360/20 apart; odd/even slots sit a little
 *  lighter/darker than `gen.l` so adjacent slots differ in two channels. */
function extendSlots(vars: Record<string, string>, gen: GenParams): Record<string, string> {
  const out = { ...vars };
  const n = SLOT_COUNT - CURATED;
  for (let k = CURATED + 1; k <= SLOT_COUNT; k++) {
    const i = k - CURATED - 1;
    const hue = (9 + (i * 360) / n) % 360;
    out[`--s${k}`] = oklchToHex(gen.l + (i % 2 ? 0.06 : -0.06), gen.c, hue);
  }
  return out;
}

export interface ThemeDef {
  name: string;
  vars: Record<string, string>;
  gen: GenParams;
}

const CURATED_THEMES: ThemeDef[] = [
  {
    name: "light",
    gen: { l: 0.55, c: 0.13 },
    vars: {
      "color-scheme": "light",
      "--surface-1": "#f6f6f7",
      "--shelf": "#f6f6f7",
      "--page": "#ffffff",
      "--canvas": "#f6f6f7",
      "--selection-tint": "14%",
      "--row-hover": "#e8e9ed",
      "--ink-1": "#121316",
      "--ink-2": "#51545b",
      "--ink-muted": "#686b72",
      "--grid": "#e1e2e5",
      "--baseline": "#c4c6ca",
      "--link": "#1c67c8",
      "--tok-c": "#686b72",
      "--tok-s": "#0b7a4e",
      "--tok-k": "#4a3aa7",
      "--tok-n": "#9a5b00",
      "--s1": "#4478bc",
      "--s2": "#009766",
      "--s3": "#d38f00",
      "--s4": "#056b00",
      "--s5": "#5041ae",
      "--s6": "#c54b46",
      "--s7": "#e9709e",
      "--s8": "#e66e41",
      "--s9": "#2fbbb9",
      "--s10": "#51abd7",
      "--s11": "#87b46f",
      "--s12": "#6c4686",
    },
  },
  {
    name: "dark",
    gen: { l: 0.6, c: 0.13 },
    vars: {
      "color-scheme": "dark",
      "--surface-1": "#141518",
      "--shelf": "#0c0d10",
      "--page": "#0f1013",
      "--canvas": "#050608",
      "--selection-tint": "20%",
      "--row-hover": "#20232a",
      "--ink-1": "#e6e7e9",
      "--ink-2": "#c2c5cc",
      "--ink-muted": "#8b8e94",
      "--grid": "#26282c",
      "--baseline": "#4b4e53",
      "--link": "#4c9aff",
      "--tok-c": "#8b8e94",
      "--tok-s": "#2fbe8b",
      "--tok-k": "#9085e9",
      "--tok-n": "#d99a1f",
      "--s1": "#1481f3",
      "--s2": "#46a87f",
      "--s3": "#c68413",
      "--s4": "#007600",
      "--s5": "#857dd3",
      "--s6": "#ad4b4b",
      "--s7": "#b31d60",
      "--s8": "#cb5e36",
      "--s9": "#16a295",
      "--s10": "#359eba",
      "--s11": "#81a05a",
      "--s12": "#77569b",
    },
  },
];

export const THEMES: ThemeDef[] = CURATED_THEMES.map((t) => ({ ...t, vars: extendSlots(t.vars, t.gen) }));

/** Index the toggle rests at when the user hasn't picked a theme. */
export const defaultThemeIndex = (dark: boolean) => (dark ? 1 : 0);

export function applyThemeVars(i: number | null) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (i === null) {
    // Let the shell's prefers-color-scheme rules take over again.
    for (const k of Object.keys(THEMES[0]!.vars)) root.style.removeProperty(k);
  } else {
    for (const [k, v] of Object.entries(THEMES[i]!.vars)) root.style.setProperty(k, v);
  }
}
