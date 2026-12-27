// The motion store is the single source of per-frame truth: flat layout
// coordinates tweened by transitions, mapped through the cylinder, composed
// with per-band scroll offsets, and faded by the scroll window — all stepped
// with explicit dt so every behavior pins down deterministically under bun
// test with no Threlte and no clock.
import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { buildModel } from "../data";
import { cfg, node } from "../test-helpers";
import { edgeTangent } from "./arrowFrame";
import { BAND_Y, CARD_W, cardGraph, FOCUS_Z, layoutCards } from "./cardLayout";
import { arcFade, arcScale, CYL_R, cylPose, FADE_END, FADE_START, SCALE_MIN } from "./cylinder";
import { createCardMotion, HEAD_H } from "./motion.svelte";
import { DURATION_MS, easeOutCubic } from "./transition";

const close = (a: number, b: number, eps = 1e-9) => expect(Math.abs(a - b)).toBeLessThan(eps);

const model = buildModel({
  nodes: [
    node("f", "Decision", "Focus"),
    node("a", "Pattern", "Alpha"),
    node("b", "Playbook", "Bravo"),
    node("c", "Reference", "Charlie"),
  ],
  edges: [
    { s: "a", t: "f" },
    { s: "f", t: "b" },
    { s: "c", t: "a" },
  ],
  cfg: cfg(),
});
const all = () => true;
const layoutF = () => layoutCards(cardGraph(model, "f", 1, all)!);
const layoutF2 = () => layoutCards(cardGraph(model, "f", 2, all)!);
const layoutA = () => layoutCards(cardGraph(model, "a", 1, all)!);

// A hub wide enough that its in-band extends past the fade window.
const wideModel = buildModel({
  nodes: [
    node("f", "Decision", "Focus"),
    ...Array.from({ length: 13 }, (_, i) => node(`n${String(i).padStart(2, "0")}`, "Pattern", `N${i}`)),
    node("gp", "Reference", "Grandparent"), // links into n00 (ring 2)
  ],
  edges: [
    ...Array.from({ length: 13 }, (_, i) => ({ s: `n${String(i).padStart(2, "0")}`, t: "f" })),
    { s: "gp", t: "n00" },
  ],
  cfg: cfg(),
});
const wideLayout = () => layoutCards(cardGraph(wideModel, "f", 2, all)!);

describe("first layout & settled state", () => {
  test("first setLayout settles instantly at cylinder poses", () => {
    const m = createCardMotion({ reducedMotion: () => false });
    m.setLayout(layoutF());
    expect(m.settled).toBe(true);
    const f = m.sample("f")!;
    close(f.pos.x, 0, 1e-6);
    close(f.pos.y, 0, 1e-6);
    close(f.pos.z, FOCUS_Z, 1e-6);
    const flatA = layoutF().byId["a"]!;
    const expected = cylPose(flatA.x, flatA.y, flatA.z, "v");
    expect(m.sample("a")!.pos.distanceTo(expected.pos)).toBeLessThan(1e-6);
    expect(m.renderList.map((r) => r.id).sort()).toEqual(["a", "b", "f"]);
  });

  test("settled arrows satisfy the glue invariant against cylinder poses", () => {
    const m = createCardMotion({ reducedMotion: () => false });
    m.setLayout(layoutF());
    for (const a of m.arrowStates()) {
      const from = m.sample(a.fromId)!;
      const anchorWorld = new THREE.Vector3(a.fromLocal.x, a.fromLocal.y, 0).applyQuaternion(from.quat).add(from.pos);
      expect(a.path[0]!.distanceTo(anchorWorld)).toBeLessThan(1e-9);
      close(a.opacity, 0.85);
    }
  });

  test("setLayout(null) clears everything and stays settled", () => {
    const m = createCardMotion({ reducedMotion: () => false });
    m.setLayout(layoutF());
    m.setLayout(null);
    expect(m.settled).toBe(true);
    expect(m.renderList).toEqual([]);
    expect(m.sample("f")).toBeNull();
  });
});

describe("refocus transition", () => {
  const start = () => {
    const m = createCardMotion({ reducedMotion: () => false });
    m.setLayout(layoutF());
    m.setLayout(layoutA());
    return m;
  };

  for (const id of ["constructor", "toString", "hasOwnProperty", "__proto__"]) {
    test(`refocusing animates and removes the outgoing ${id} card`, () => {
      const graph = buildModel({
        nodes: ["a", "f", id].map((key) => node(key, "Decision")),
        edges: [
          { s: "a", t: "f" },
          { s: "f", t: id },
        ],
      });
      const m = createCardMotion({ reducedMotion: () => false });
      m.setLayout(layoutCards(cardGraph(graph, "f", 1, all)!));
      expect(m.sample(id)).not.toBeNull();
      m.setLayout(layoutCards(cardGraph(graph, "a", 1, all)!));
      expect(m.renderList.find((r) => r.id === id)?.exiting).toBe(true);
      m.step(DURATION_MS);
      expect(m.sample(id)).toBeNull();
    });
  }

  test("keeps exiting cards mounted, settles exactly at the duration", () => {
    const m = start();
    expect(m.settled).toBe(false);
    expect(m.renderList.find((r) => r.id === "b")!.exiting).toBe(true);
    for (let i = 0; i < 41; i++) m.step(10);
    expect(m.settled).toBe(false);
    m.step(10);
    expect(m.settled).toBe(true);
    expect(m.sample("b")).toBeNull();
    const flat = layoutA();
    for (const id of ["a", "c", "f"]) {
      const p = flat.byId[id]!;
      const expected = cylPose(p.x, p.y, p.z, "v");
      expect(m.sample(id)!.pos.distanceTo(expected.pos)).toBeLessThan(1e-6);
    }
  });

  test("progress reports the eased curve; deterministic stepping", () => {
    const m1 = start();
    const m2 = start();
    for (let i = 0; i < 21; i++) m1.step(10);
    close(m1.progress, easeOutCubic(210 / DURATION_MS), 1e-9);
    for (let i = 0; i < 21; i++) m1.step(10);
    m2.step(DURATION_MS);
    for (const id of ["a", "f", "c"]) {
      expect(m1.sample(id)!.pos.distanceTo(m2.sample(id)!.pos)).toBeLessThan(1e-9);
    }
  });

  test("interrupt retargets from the live mid-flight state", () => {
    const m = start();
    for (let i = 0; i < 15; i++) m.step(10);
    const live = m.sample("a")!.pos.clone();
    m.setLayout(layoutF());
    expect(m.settled).toBe(false);
    expect(m.sample("a")!.pos.distanceTo(live)).toBeLessThan(1e-6);
  });

  test("cascading interrupts keep exiting cards from older layouts renderable", () => {
    const m = start();
    m.step(10);
    m.setLayout(layoutCards(cardGraph(model, "c", 1, all)!));
    expect(m.renderList.find((r) => r.id === "b")?.exiting).toBe(true);
    expect(m.sample("b")).not.toBeNull();
    for (let i = 0; i < 43; i++) m.step(10);
    expect(m.settled).toBe(true);
    expect(m.sample("b")).toBeNull();
  });

  test("a re-derived but identical layout never animates (theme flips)", () => {
    const m = createCardMotion({ reducedMotion: () => false });
    m.setLayout(layoutF());
    m.setLayout(layoutF());
    expect(m.settled).toBe(true);
  });

  test("reduced motion snaps refocus instantly", () => {
    const m = createCardMotion({ reducedMotion: () => true });
    m.setLayout(layoutF());
    m.setLayout(layoutA());
    expect(m.settled).toBe(true);
    expect(m.sample("b")).toBeNull();
  });

  test("flow toggle with the same focus animates cards to the reoriented cylinder", () => {
    const m = createCardMotion({ reducedMotion: () => false });
    m.setLayout(layoutF());
    const vPos = m.sample("a")!.pos.clone();
    m.setLayout(layoutCards(cardGraph(model, "f", 1, all)!, { flow: "h" }), "h");
    expect(m.settled).toBe(false);
    // Flat coords carry over exactly; the only start-of-transition delta is
    // the cylinder curvature plane switching axes — a z-only sag of
    // R(1-cos(band/R)) at card a's band coordinate (BAND_Y[1]).
    const zSag = CYL_R * (1 - Math.cos(BAND_Y[1] / CYL_R));
    expect(m.sample("a")!.pos.distanceTo(vPos)).toBeLessThan(zSag + 0.5);
    for (let i = 0; i < 42; i++) m.step(10);
    const flatH = layoutCards(cardGraph(model, "f", 1, all)!, { flow: "h" });
    const p = flatH.byId["a"]!;
    // Horizontal flow: the band (curved, scrollable) axis is y; cross is x.
    expect(m.sample("a")!.pos.distanceTo(cylPose(p.y, p.x, p.z, "h").pos)).toBeLessThan(1e-6);
    close(m.sample("f")!.pos.x, 0, 1e-6); // focus stays centered
  });
});

describe("arrows", () => {
  test("only connectors to compact second hops are dimmed in either direction", () => {
    const g = {
      focusId: "f",
      root: false,
      in1: [{ id: "a", kind: "card" as const, twoWay: false }],
      out1: [{ id: "b", kind: "card" as const, twoWay: false }],
      in2: [{ id: "c", parent: "a", kind: "card" as const }],
      out2: [{ id: "d", parent: "b", kind: "card" as const }],
    };
    for (const compactOuter of [false, true]) {
      const m = createCardMotion();
      m.setLayout(layoutCards(g, { compactOuter }));
      expect(m.arrowStates()).toHaveLength(4);
      for (const a of m.arrowStates()) {
        const secondary = a.fromId === "c" || a.toId === "d";
        close(a.opacity, compactOuter && secondary ? 0.425 : 0.85);
      }
    }
  });

  test("arrowList mirrors tracked keys; exit arrows unmount at settle", () => {
    const m = createCardMotion({ reducedMotion: () => false });
    m.setLayout(layoutF());
    expect(m.arrowList.map((a) => a.key).sort()).toEqual(["a→f", "f→b"]);
    m.setLayout(layoutA());
    expect(m.arrowList.map((a) => a.key).sort()).toEqual(["a→f", "c→a", "f→b"]);
    for (let i = 0; i < 42; i++) m.step(10);
    expect(m.arrowList.map((a) => a.key).sort()).toEqual(["a→f", "c→a"]);
  });

  test("heads stay pinned to card edges mid-flight (glue + base-center stem)", () => {
    const m = createCardMotion({ reducedMotion: () => false });
    m.setLayout(layoutF());
    m.setLayout(layoutA());
    for (let i = 0; i < 15; i++) m.step(10);
    for (const a of m.arrowStates()) {
      const from = m.sample(a.fromId)!;
      const to = m.sample(a.toId)!;
      // Anchors live on the RENDERED (aperture-scaled) card edges.
      const anchorFrom = new THREE.Vector3(a.fromLocal.x * from.scale, a.fromLocal.y * from.scale, 0)
        .applyQuaternion(from.quat)
        .add(from.pos);
      expect(a.path[0]!.distanceTo(anchorFrom)).toBeLessThan(1e-9);
      const tt = edgeTangent(a.toLocal, to.w, to.h);
      const toTan = new THREE.Vector3(tt.x, tt.y, 0).applyQuaternion(to.quat);
      const anchorTo = new THREE.Vector3(a.toLocal.x * to.scale, a.toLocal.y * to.scale, 0)
        .applyQuaternion(to.quat)
        .add(to.pos);
      const last = a.path[a.path.length - 1]!;
      expect(last.distanceTo(anchorTo.clone().addScaledVector(toTan, HEAD_H * to.scale))).toBeLessThan(1e-9);
      const apex = new THREE.Vector3(0, (HEAD_H * to.scale) / 2, 0).applyQuaternion(a.head.quat).add(a.head.pos);
      expect(apex.distanceTo(anchorTo)).toBeLessThan(1e-9);
    }
  });
});

describe("scroll", () => {
  for (const flow of ["h", "v"] as const) {
    for (const lane of ["in", "out"] as const) {
      test(`${flow}/${lane}: fitting first hops recenter and stay still while second hops scroll`, () => {
        const direct = Array.from({ length: 8 }, (_, i) => ({ id: `p${i}`, kind: "card" as const, twoWay: false }));
        const linked = Array.from({ length: 45 }, (_, i) => ({ id: `c${i}`, parent: "p4", kind: "card" as const }));
        const layout = layoutCards(
          {
            focusId: "f",
            root: false,
            in1: lane === "in" ? direct : [],
            in2: lane === "in" ? linked : [],
            out1: lane === "out" ? direct : [],
            out2: lane === "out" ? linked : [],
          },
          { flow, compactOuter: true },
        );
        const m = createCardMotion();
        m.setLayout(layout, flow);
        const first = layout.byId.p0!;
        const start = flow === "h" ? first.y : first.x;
        const half = Math.abs(start) + (flow === "h" ? first.h : first.w) / 2;
        m.setWindow(half - 5);
        m.scrollBy(lane, 100);
        close(m.sample("p0")!.effBand, start - 5);
        m.setWindow(half);
        for (const delta of [0, -1e6, 1e6]) {
          const before = m.sample("c22")!.effBand;
          m.scrollBy(lane, delta);
          if (delta) expect(m.sample("c22")!.effBand).not.toBe(before);
          for (const { id } of direct) {
            const card = layout.byId[id]!;
            close(m.sample(id)!.effBand, flow === "h" ? card.y : card.x);
            close(m.sample(id)!.opacity, 1);
          }
        }
      });
      test(`${flow}/${lane}: fitting second hops stay anchored even inside the edge fade`, () => {
        for (const compactOuter of [true, false]) {
          const direct = Array.from({ length: 21 }, (_, i) => ({ id: `p${i}`, kind: "card" as const, twoWay: false }));
          const linked = Array.from({ length: 7 }, (_, i) => ({ id: `c${i}`, parent: "p10", kind: "card" as const }));
          const layout = layoutCards(
            {
              focusId: "f",
              root: false,
              in1: lane === "in" ? direct : [],
              in2: lane === "in" ? linked : [],
              out1: lane === "out" ? direct : [],
              out2: lane === "out" ? linked : [],
            },
            { flow, compactOuter },
          );
          const m = createCardMotion();
          m.setLayout(layout, flow);
          const edge = layout.byId.c0!;
          const half = Math.abs(flow === "h" ? edge.y : edge.x) + (flow === "h" ? edge.h : edge.w) / 2;
          m.setWindow(half - 5);
          m.scrollBy(lane, 100);
          close(m.sample("c3")!.effBand, -5);
          m.setWindow(half);
          for (const delta of [0, -1e6, 1e6]) {
            m.scrollBy(lane, delta);
            for (const { id } of linked) {
              const card = layout.byId[id]!;
              close(m.sample(id)!.effBand, flow === "h" ? card.y : card.x);
              close(m.sample(id)!.opacity, 1);
            }
            if (delta) expect(Math.sign(m.sample("p10")!.effBand)).toBe(-Math.sign(delta));
          }
        }
      });
      test(`${flow}/${lane}: the shorter column stops while its linked column keeps scrolling`, () => {
        const direct = Array.from({ length: 17 }, (_, i) => ({ id: `p${i}`, kind: "card" as const, twoWay: false }));
        const linked = Array.from({ length: 45 }, (_, i) => ({
          id: `c${i}`,
          parent: lane === "in" ? "p8" : "other-p8",
          kind: "card" as const,
        }));
        const layout = layoutCards(
          {
            focusId: "f",
            root: false,
            in1: direct,
            out1: direct.map((c) => ({ ...c, id: `other-${c.id}` })),
            in2: lane === "in" ? linked : [],
            out2: lane === "out" ? linked : [],
          },
          { flow },
        );
        const m = createCardMotion({ reducedMotion: () => false });
        m.setLayout(layout, flow);
        m.setWindow(500);
        const edge = () => m.window.fadeEnd - (flow === "h" ? directCard.h : directCard.w) / 2;
        const directCard = layout.byId.p0!;
        const column = (ring: number) => layout.cards.filter((c) => c.lane === lane && c.ring === ring);
        const axis = (c: (typeof layout.cards)[number]) => (flow === "h" ? c.y : c.x);
        const other = layout.cards.find((c) => c.ring === 1 && c.lane !== lane)!;
        for (const dir of [1, -1]) {
          m.scrollBy(lane, -m.scroll[lane]);
          const end = (ring: number) => column(ring).sort((a, b) => dir * (axis(b) - axis(a)))[0]!;
          const inner = end(1),
            outer = end(2);
          m.scrollBy(lane, dir * (Math.abs(axis(inner)) - edge()));
          const stop = m.sample(inner.id)!.effBand;
          const before = m.sample(outer.id)!.effBand;
          m.scrollBy(lane, dir * 100);
          close(m.sample(inner.id)!.effBand, stop);
          close(m.sample(outer.id)!.effBand, before - dir * 100);
          m.scrollBy(lane, dir * 1e6);
          close(m.sample(inner.id)!.effBand, dir * edge());
          close(m.sample(outer.id)!.effBand, dir * edge());
          close(m.sample(other.id)!.effBand, axis(other));
          expect(m.overflow.some((c) => c.lane === lane && c.dir === dir)).toBe(false);
          m.scrollBy(lane, -dir * 100);
          close(m.sample(outer.id)!.effBand, dir * (edge() + 100));
        }
        m.setWindow(750); // even the 17-card horizontal column still overflows
        const last = column(1).sort((a, b) => axis(a) - axis(b))[0]!;
        const outerEnd = column(2).sort((a, b) => axis(a) - axis(b))[0]!;
        close(m.sample(last.id)!.effBand, -edge());
        close(m.sample(outerEnd.id)!.effBand, -edge());
        close(m.scroll[lane], axis(outerEnd) + edge());
        const pose = m.pose(last.id)!;
        m.setLayout(layoutCards(cardGraph(model, "f", 1, all)!, { flow }), flow);
        close(m.pose(last.id)!.distanceTo(pose), 0, 1e-6);
      });
    }
  }
  const secondaryCluster = (compactOuter: boolean) =>
    layoutCards(
      {
        focusId: "f",
        root: false,
        in1: Array.from({ length: 5 }, (_, i) => ({ id: `p${i}`, kind: "card", twoWay: false })),
        in2: Array.from({ length: 14 }, (_, i) => ({ id: `c${i}`, kind: "card", parent: "p0" })),
        out1: [],
        out2: [],
      },
      { flow: "h", compactOuter },
    );
  test("scroll and resize during reflow preserve eased offsets and fades", () => {
    const m = createCardMotion({ reducedMotion: () => false });
    m.setWindow(426);
    m.setLayout(secondaryCluster(false), "h");
    m.setLayout(secondaryCluster(true), "h");
    for (const dt of [0, DURATION_MS / 3]) {
      m.step(dt);
      const before = m.sample("c6")!.effBand;
      m.scrollBy("in", 1);
      close(m.sample("c6")!.effBand, before - 1);
      for (const resize of [false, true]) {
        if (resize) {
          const scale = m.sample("c6")!.scale;
          const end = 424 + dt / DURATION_MS;
          m.setWindow(end);
          const card = m.sample("c6")!;
          expect(card.scale).not.toBe(scale);
          close(card.scale, arcScale(card.effBand, end));
        }
        const pose = () =>
          ["c0", "c6", "c13"].map((id) => {
            const s = m.sample(id)!;
            return [s.effBand, s.opacity, s.scale];
          });
        const snapshot = pose();
        m.step(0);
        expect(pose()).toEqual(snapshot);
      }
    }
  });
  test("offset secondary cluster uses only its actual excess when parents fit", () => {
    const layout = secondaryCluster(true);
    const m = createCardMotion();
    m.setLayout(layout, "h");
    m.setWindow(441);
    close(m.scrollLimit("in"), 0);
    close(m.sample("c0")!.effBand, 416);
    close(m.sample("c13")!.effBand, -416);
    m.setWindow(426);
    for (const dir of [1, -1]) {
      m.scrollBy("in", dir * 1e5);
      close(m.scroll.in, dir * 8);
      close(m.sample(dir > 0 ? "c0" : "c13")!.opacity, 1);
    }
  });
  test("a centered outer ring that fits stays visible while the inner ring scrolls", () => {
    const layout = layoutCards(
      {
        focusId: "f",
        root: false,
        in1: [],
        in2: [],
        out1: Array.from({ length: 21 }, (_, i) => ({ id: `p${i}`, kind: "card", twoWay: false })),
        out2: [{ id: "kid", parent: "p10", kind: "card" }],
      },
      { flow: "h" },
    );
    const m = createCardMotion();
    m.setLayout(layout, "h");
    for (const delta of [-1e6, 1e6]) {
      m.scrollBy("out", delta);
      close(m.sample("kid")!.effBand, 0);
      close(m.sample("kid")!.opacity, 1);
      expect(Math.sign(m.sample("p10")!.effBand)).toBe(-Math.sign(delta));
    }
  });

  const start = () => {
    const m = createCardMotion({ reducedMotion: () => false });
    m.setLayout(wideLayout());
    return m;
  };

  test("bands wider than the window get scroll room; narrow bands do not", () => {
    const m = start();
    expect(m.scrollLimit("in")).toBeGreaterThan(0);
    expect(m.scrollLimit("out")).toBe(0); // no out-links at all
    m.scrollBy("out", 500);
    expect(m.scroll.out).toBe(0);
  });

  test("scrolling moves only that band; the focus card never moves", () => {
    const m = start();
    const focusBefore = m.sample("f")!.pos.clone();
    const aBefore = m.sample("n06")!.pos.clone();
    m.scrollBy("in", 300);
    expect(m.sample("f")!.pos.distanceTo(focusBefore)).toBeLessThan(1e-9);
    const aAfter = m.sample("n06")!.pos;
    expect(aAfter.distanceTo(aBefore)).toBeGreaterThan(100);
    close(m.scroll.in, 300);
  });

  test("clamps to the limit; edge cards fade in as they scroll into the window", () => {
    const m = start();
    const L = m.scrollLimit("in");
    m.scrollBy("in", 1e9);
    close(m.scroll.in, L);
    // The rightmost band card is now inside the window: fully visible.
    const flat = wideLayout();
    const maxBand = Math.max(...flat.cards.filter((c) => c.lane === "in" && c.ring === 1).map((c) => c.x));
    const edgeId = flat.cards.find((c) => c.x === maxBand && c.ring === 1)!.id;
    close(m.sample(edgeId)!.opacity, 1, 1e-6);
    // And the leftmost card has scrolled out past the fade edge.
    const minBand = Math.min(...flat.cards.filter((c) => c.lane === "in" && c.ring === 1).map((c) => c.x));
    const farId = flat.cards.find((c) => c.x === minBand && c.ring === 1)!.id;
    close(m.sample(farId)!.opacity, arcFade(minBand - L), 1e-6);
    expect(m.sample(farId)!.opacity).toBe(0);
  });

  test("aperture: cards shrink toward the window edge; picking and arrows track the scaled edge", () => {
    const m = start();
    m.scrollBy("in", 300);
    // Every band card's scale follows its scrolled band distance; the focus
    // (band center) stays full size.
    close(m.sample("f")!.scale, 1);
    const flat = wideLayout();
    for (const c of flat.cards.filter((x) => x.lane === "in" && x.ring === 1)) {
      const s = m.sample(c.id)!;
      close(s.scale, arcScale(s.effBand));
      const item = m.pickItems().find((i) => i.id === c.id)!;
      close(item.w, s.w * s.scale);
      close(item.h, s.h * s.scale);
    }
    // An off-center card's arrow starts exactly on its scaled edge.
    const id = flat.cards.find((x) => x.lane === "in" && x.ring === 1 && Math.abs(x.x - 300) > 500)!.id;
    const s = m.sample(id)!;
    expect(s.scale).toBeLessThan(1);
    const a = m.arrowStates().find((x) => x.fromId === id)!;
    const anchor = new THREE.Vector3(a.fromLocal.x * s.scale, a.fromLocal.y * s.scale, 0)
      .applyQuaternion(s.quat)
      .add(s.pos);
    expect(a.path[0]!.distanceTo(anchor)).toBeLessThan(1e-9);
  });

  test("cards adopt their new band on refocus: an ex-focus scrolls with its band", () => {
    const m = createCardMotion({ reducedMotion: () => false });
    // n00 is the focus first (lane "focus"), then f takes over and n00
    // joins the wide in band — its sample must re-band or it stays pinned
    // while the band scrolls under it.
    m.setLayout(layoutCards(cardGraph(wideModel, "n00", 1, all)!));
    m.setLayout(wideLayout());
    m.step(DURATION_MS);
    expect(m.settled).toBe(true);
    const s0 = m.sample("n00")!;
    const posBefore = s0.pos.clone();
    const effBefore = s0.effBand;
    m.scrollBy("in", 200);
    const s = m.sample("n00")!;
    close(s.effBand, effBefore - 200, 1e-6);
    expect(s.pos.distanceTo(posBefore)).toBeGreaterThan(100);
    // And the new focus (previously an out-lane card) stays pinned.
    expect(m.sample("f")!.effBand).toBe(0);
  });

  test("ring-2 children track their parent while both rings can advance", () => {
    const m = start();
    const parentBefore = m.sample("n00")!.pos.clone();
    const kidBefore = m.sample("gp")!.pos.clone();
    // gp starts at the negative end; scroll toward it.
    m.scrollBy("in", -240);
    const parentDelta = m.sample("n00")!.pos.clone().sub(parentBefore);
    const kidDelta = m.sample("gp")!.pos.clone().sub(kidBefore);
    expect(parentDelta.length()).toBeGreaterThan(100);
    expect(kidDelta.distanceTo(parentDelta)).toBeLessThan(1);
  });

  test("focus-edge anchors spread the fade window across the edge and drift with scroll", () => {
    const m = start();
    const arrowFor = (id: string) => m.arrowStates().find((a) => a.fromId === id)!;
    const limit = (m.sample("f")!.w / 2) * 0.85;
    // The card sitting exactly over the focus starts anchored dead-center.
    const flat = wideLayout();
    const ring1 = flat.cards.filter((c) => c.ring === 1).sort((a, b) => a.x - b.x);
    const centerId = ring1.find((c) => c.x === 0)!.id;
    close(arrowFor(centerId).toLocal.x, 0, 1e-9);
    // Anchors are the window position compressed onto the edge: ordered and
    // SPACED — neighbors never stack on one corner point.
    const nextId = ring1[ring1.indexOf(ring1.find((c) => c.x === 0)!) + 1]!.id;
    const a0 = arrowFor(centerId).toLocal.x;
    const a1 = arrowFor(nextId).toLocal.x;
    expect(a1).toBeGreaterThan(a0);
    close(a1 - a0, (limit * (CARD_W + 52)) / FADE_END, 1); // one pitch of spacing, scaled
    // Scrolling drifts every anchor proportionally.
    m.scrollBy("in", 120);
    close(arrowFor(centerId).toLocal.x, (limit * -120) / FADE_END, 1e-6);
    // Far past the window they clamp at the edge, with lines fully faded.
    m.scrollBy("in", 1e9);
    expect(Math.abs(arrowFor("n00").toLocal.x)).toBeLessThanOrEqual(limit + 1e-9);
    close(arrowFor("n00").opacity, 0, 1e-6);
  });

  test("a refocus bakes the scroll into the start state and resets it", () => {
    const m = start();
    m.scrollBy("in", 300);
    const dragged = m.sample("n06")!.pos.clone();
    m.setLayout(layoutCards(cardGraph(wideModel, "n06", 1, all)!));
    close(m.scroll.in, 0);
    expect(m.sample("n06")!.pos.distanceTo(dragged)).toBeLessThan(1e-6); // continuity
  });
});

// The focus card keeps its scale no matter the band length: the visible
// window derives from the viewport (setWindow), and cards hidden past its
// edges are surfaced by per-edge overflow chips with counts.
describe("transition robustness", () => {
  test("a no-op relayout mid-transition keeps the in-flight arrow tracks", () => {
    const m = createCardMotion({ reducedMotion: () => false });
    m.setLayout(layoutF());
    m.setLayout(layoutA()); // transition starts: f→b becomes an exit arrow
    const keysMid = m.arrowList.map((a) => a.key).sort();
    expect(keysMid).toContain("f→b");
    m.setLayout(layoutA()); // identical re-derive (filter churn, theme flip)
    expect(m.settled).toBe(false);
    // The adopt path must NOT rebuild tracks from the next layout alone —
    // that dropped exit arrows mid-flight and reset shared ones to "enter".
    expect(m.arrowList.map((a) => a.key).sort()).toEqual(keysMid);
    for (let i = 0; i < 42; i++) m.step(10);
    expect(m.arrowList.map((a) => a.key).sort()).toEqual(["a→f", "c→a"]);
  });

  test("transition start preserves the on-screen opacity of window-faded cards", () => {
    const m = createCardMotion({ reducedMotion: () => false });
    m.setLayout(wideLayout());
    m.setWindow(500);
    const flat = wideLayout();
    const id = flat.cards.find((c) => c.ring === 1 && Math.abs(c.x - 464) < 1)!.id;
    const before = m.sample(id)!.opacity;
    expect(before).toBeGreaterThan(0);
    expect(before).toBeLessThan(1); // genuinely mid-ramp
    m.setLayout(layoutCards(cardGraph(wideModel, "n06", 1, all)!));
    m.step(1);
    // Baking the DISPLAY opacity (fade already applied) into the track and
    // then fading again on reproject squared the fade — a visible dip on
    // the first frame of every refocus.
    close(m.sample(id)!.opacity, before, 0.02);
  });
});

describe("viewport window & overflow", () => {
  const start = () => {
    const m = createCardMotion({ reducedMotion: () => false });
    m.setLayout(wideLayout());
    return m;
  };
  // wideLayout ring-1 in band: 13 cards at ±232 pitch (±1392 extremes),
  // plus gp (ring 2) anchored at band -1392.

  test("setWindow pulls the fade edge in: far cards hide, scroll room grows", () => {
    const m = start();
    const flat = wideLayout();
    const id696 = flat.cards.find((c) => c.ring === 1 && Math.abs(c.x - 696) < 1)!.id;
    expect(m.sample(id696)!.opacity).toBeGreaterThan(0); // default 920 window
    const limitBefore = m.scrollLimit("in");
    m.setWindow(500);
    expect(m.window.fadeEnd).toBe(500);
    // Narrow stages keep their fade too: the floor sits far below any real
    // viewport so cards never hard-clip at a panel edge (chips stay pinned
    // inside at fadeEnd - 40).
    m.setWindow(200);
    expect(m.window.fadeEnd).toBe(200);
    m.setWindow(50);
    expect(m.window.fadeEnd).toBe(160);
    m.setWindow(500);
    expect(m.sample(id696)!.opacity).toBe(0);
    expect(m.sample(id696)!.scale).toBeCloseTo(SCALE_MIN, 6); // aperture follows
    expect(m.scrollLimit("in")).toBeGreaterThan(limitBefore);
  });

  test("overflow chips count hidden cards per band edge and track the scroll", () => {
    const m = start();
    m.setWindow(500);
    // Visible: bands 0, ±232, ±464. Hidden ring 1: ±696..±1392 (4 a side);
    // gp (ring 2, band -1392) joins the negative side.
    const neg = m.overflow.find((c) => c.lane === "in" && c.dir === -1)!;
    const pos = m.overflow.find((c) => c.lane === "in" && c.dir === 1)!;
    expect(neg.count).toBe(5);
    expect(pos.count).toBe(4);
    expect(m.overflow.some((c) => c.lane === "out")).toBe(false); // nothing there
    m.scrollBy("in", 232); // one pitch toward the positive edge
    expect(m.overflow.find((c) => c.lane === "in" && c.dir === -1)!.count).toBe(6);
    expect(m.overflow.find((c) => c.lane === "in" && c.dir === 1)!.count).toBe(3);
  });

  test("chips clear during a transition and recompute at settle", () => {
    const m = start();
    m.setWindow(500);
    expect(m.overflow.length).toBeGreaterThan(0);
    m.setLayout(layoutCards(cardGraph(wideModel, "n00", 1, all)!));
    expect(m.overflow).toEqual([]); // mid-flight: counts would lie
    for (let i = 0; i < 42; i++) m.step(10);
    expect(m.settled).toBe(true);
    // n00's neighborhood is tiny — everything fits, no chips.
    expect(m.overflow).toEqual([]);
    m.setLayout(wideLayout());
    for (let i = 0; i < 42; i++) m.step(10);
    expect(m.overflow.length).toBeGreaterThan(0); // recomputed at settle
  });
});

describe("view tween", () => {
  test("camera-only frames reuse arrow samples; scrolling replaces them", () => {
    const m = createCardMotion({ reducedMotion: () => false });
    m.setLayout(wideLayout());
    m.setViewTargets(1, 0, 0);
    const initial = m.arrowStates();
    m.setViewTargets(0.5, 10, 20);
    m.step(16);
    expect(m.arrowStates()).toBe(initial);
    m.scrollBy("in", 100);
    expect(m.arrowStates()).not.toBe(initial);
  });

  test("first targets seed instantly; later ones ease exponentially and snap", () => {
    const m = createCardMotion({ reducedMotion: () => false });
    m.setLayout(layoutF());
    m.setViewTargets(0.5, -100, 40);
    close(m.view.zoom, 0.5);
    close(m.view.cx, -100);
    close(m.view.cy, 40);
    expect(m.settled).toBe(true);
    m.setViewTargets(1, 0, 0);
    expect(m.settled).toBe(false);
    m.step(90);
    close(m.view.zoom, 0.5 + 0.5 * (1 - Math.exp(-1)), 1e-6);
    close(m.view.cx, -100 * Math.exp(-1), 1e-6);
    close(m.view.cy, 40 * Math.exp(-1), 1e-6);
    for (let i = 0; i < 200; i++) m.step(90);
    close(m.view.zoom, 1);
    close(m.view.cx, 0);
    close(m.view.cy, 0);
    expect(m.settled).toBe(true);
  });

  test("reduced motion snaps view targets", () => {
    const m = createCardMotion({ reducedMotion: () => true });
    m.setLayout(layoutF());
    m.setViewTargets(0.5, -100, 0);
    m.setViewTargets(0.8, -50, 20);
    close(m.view.zoom, 0.8);
    close(m.view.cx, -50);
    close(m.view.cy, 20);
    expect(m.settled).toBe(true);
  });
});

describe("ring2 lift sanity", () => {
  test("depth-2 layouts settle every card on the cylinder", () => {
    const m = createCardMotion({ reducedMotion: () => false });
    m.setLayout(layoutF2());
    const flat = layoutF2();
    for (const c of flat.cards) {
      const expected = cylPose(c.x, c.y, c.z, "v");
      expect(m.sample(c.id)!.pos.distanceTo(expected.pos)).toBeLessThan(1e-6);
    }
    void BAND_Y; // referenced to keep layout-constant import meaningful
    void FADE_END;
  });
});
