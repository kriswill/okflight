<script lang="ts" module>
  import type * as THREE_NS from "three";
  import type { RenderEntry } from "./motion.svelte";

  /** Refs a Card registers for imperative per-frame writes. */
  export interface CardRefs {
    group: THREE_NS.Group;
    boxMesh: THREE_NS.Mesh;
    faceMesh: THREE_NS.Mesh;
    boxMat: THREE_NS.MeshBasicMaterial;
    faceMat: THREE_NS.MeshBasicMaterial;
    entry: RenderEntry;
    /** Request/release the lazy face texture (see Card.svelte). */
    wantFace: (want: boolean) => void;
    hasFace: () => boolean;
  }

  /** Refs an ElbowArrow registers. */
  export interface ArrowRefs {
    tubeMesh: THREE_NS.Mesh;
    headMesh: THREE_NS.Mesh;
    tailMesh: THREE_NS.Mesh | null;
    /** Additive glow tube behind the line (dark surfaces only). */
    haloMesh: THREE_NS.Mesh | null;
    tubeMat: THREE_NS.MeshBasicMaterial;
    headMat: THREE_NS.MeshBasicMaterial;
    tailMat: THREE_NS.MeshBasicMaterial | null;
    haloMat: THREE_NS.MeshBasicMaterial | null;
    /** Gradient endpoints (already glow-lifted), read on every tube rebuild. */
    from: THREE_NS.Color;
    to: THREE_NS.Color;
  }
</script>

<script lang="ts">
  // Inside-the-Canvas root under the motion system. Svelte reactivity here
  // handles STRUCTURE only (mounting cards/arrows from motion.renderList/
  // arrowList, colors, textures); a single frame task samples the motion
  // store and imperatively writes every transform, opacity, tube geometry,
  // and the camera (single-writer rule). Dragging rotates one pivot group
  // about the dome center — no per-card work at all.
  import { T, useTask, useThrelte } from "@threlte/core";
  import { untrack } from "svelte";
  import * as THREE from "three";
  import { ndc as toNdc } from "../gl/pointer";
  import { mark } from "../perf";
  import type { VizState } from "../state.svelte";
  import { tubeGradient } from "./arrowFrame";
  import Card from "./Card.svelte";
  import { burnInk, CARD_RADIUS, inkFor } from "./cardFace";
  import { BAND_X, BAND_Y, CARD_W, CARD_H, MARKER_SIZE, fitView, type CardLayout } from "./cardLayout";
  import { cylPose } from "./cylinder";
  import ElbowArrow from "./ElbowArrow.svelte";
  import { createCardMotion, type ArrowState, type OverflowChip as Chip } from "./motion.svelte";
  import OverflowChip, { CHIP_H, CHIP_W } from "./OverflowChip.svelte";
  import { pickCard3 } from "./picking";

  const { viz, layout }: { viz: VizState; layout: CardLayout } = $props();

  const { size, invalidate, renderer } = useThrelte();

  // Dead-on orthographic view: visual depth comes from the cylinder tilt
  // and card slabs alone, so bands and arrows line up with the screen axes.
  const EYE = new THREE.Vector3(0, 0, 900);
  const TUBE_R = 1.4;
  /** Tube tessellation — tubeGradient's ring math must match. */
  const TUBULAR = 40;
  const RADIAL = 6;
  /** Halo tube: wider, faint, additive — reads as glow on dark surfaces. */
  const HALO_R = TUBE_R * 2.8;
  const HALO_OPACITY = 0.21;

  const motion = createCardMotion();

  let cam = $state<THREE.OrthographicCamera | undefined>();

  /* --- registries + frame application ------------------------------------ */
  const cardRefs = new Map<string, CardRefs>();
  const arrowRefs = new Map<string, ArrowRefs>();
  let hovered: string | null = null;

  const DEPTH = 8;
  /** Hysteresis for releasing lazy face textures: keep them a bit past the
   *  fade edge so scrolling back and forth doesn't thrash canvas creation. */
  const FACE_RELEASE = 1.5;
  const applyCard = (id: string, refs: CardRefs) => {
    const s = motion.sample(id);
    if (!s) return;
    refs.group.position.copy(s.pos);
    refs.group.quaternion.copy(s.quat);
    // Aperture depth cue: the whole card shrinks with its sample scale
    // (arrow anchors and picking follow it inside the motion store).
    refs.group.scale.setScalar(s.scale * (hovered === id ? 1.03 : 1));
    // Inset the slab past the rounded face corner along its diagonal.
    const inset = Math.ceil(CARD_RADIUS * (1 - Math.SQRT1_2)) + 1;
    refs.boxMesh.scale.set((s.w - 2 * inset) * s.sx, (s.h - 2 * inset) * s.sy, DEPTH);
    refs.faceMesh.scale.set(s.w * s.sx, s.h * s.sy, 1);
    refs.boxMat.opacity = s.opacity;
    refs.faceMat.opacity = s.opacity;
    // Fully faded cards should not catch the eye as z-fighting ghosts.
    const visible = s.opacity > 0.004;
    refs.group.visible = visible;
    // Lazy faces: texture visible cards, release ones far outside the
    // window (in between: keep whatever exists — hysteresis).
    if (visible) refs.wantFace(true);
    else if (Math.abs(s.effBand) > motion.window.fadeEnd * FACE_RELEASE) refs.wantFace(false);
  };

  let tubeBuilds = 0;
  const applyArrow = (a: ArrowState, refs: ArrowRefs) => {
    // Invisible arrows (both ends outside the window, or fully faded) get
    // no geometry work at all: a hub's hundreds of hidden connectors would
    // otherwise rebuild a TubeGeometry each per frame. Every path that can
    // change visibility produces fresh samples, so a connector
    // scrolling into view rebuilds on that same frame.
    const visible = a.opacity > 0.004;
    refs.tubeMesh.visible = visible;
    refs.headMesh.visible = visible;
    if (refs.tailMesh) refs.tailMesh.visible = visible;
    if (refs.haloMesh) refs.haloMesh.visible = visible;
    if (!visible) return;
    tubeBuilds++;
    const curve = new THREE.CatmullRomCurve3(a.path);
    // Same CPU gradient array for tube and halo (separate GL buffers).
    const grad = tubeGradient(refs.from, refs.to, TUBULAR, RADIAL);
    const old = refs.tubeMesh.geometry;
    const tube = new THREE.TubeGeometry(curve, TUBULAR, TUBE_R, RADIAL, false);
    tube.setAttribute("color", new THREE.BufferAttribute(grad, 3));
    refs.tubeMesh.geometry = tube;
    old?.dispose();
    if (refs.haloMesh) {
      const oldHalo = refs.haloMesh.geometry;
      const halo = new THREE.TubeGeometry(curve, TUBULAR, HALO_R, RADIAL, false);
      halo.setAttribute("color", new THREE.BufferAttribute(grad, 3));
      refs.haloMesh.geometry = halo;
      oldHalo?.dispose();
    }
    refs.headMesh.position.copy(a.head.pos);
    refs.headMesh.quaternion.copy(a.head.quat);
    if (a.tailHead && refs.tailMesh) {
      refs.tailMesh.position.copy(a.tailHead.pos);
      refs.tailMesh.quaternion.copy(a.tailHead.quat);
    }
    refs.tubeMat.opacity = a.opacity;
    refs.headMat.opacity = a.opacity;
    if (refs.tailMat) refs.tailMat.opacity = a.opacity;
    if (refs.haloMat) refs.haloMat.opacity = a.opacity * HALO_OPACITY;
  };

  const applyCamera = () => {
    if (!cam) return;
    const v = motion.view;
    cam.position.set(EYE.x + v.cx, EYE.y + v.cy, EYE.z);
    cam.lookAt(v.cx, v.cy, 0);
    cam.zoom = v.zoom;
    cam.updateProjectionMatrix();
  };

  // Motion replaces the sample array whenever paths change. Camera-only
  // easing must not rebuild every connector's tube and halo each frame.
  let lastArrows: ArrowState[] | undefined;
  const applyFrame = () => {
    for (const [id, refs] of cardRefs) applyCard(id, refs);
    const arrows = motion.arrowStates();
    if (arrows !== lastArrows) {
      lastArrows = arrows;
      for (const a of arrows) {
        const refs = arrowRefs.get(a.key);
        if (refs) applyArrow(a, refs);
      }
    }
    applyCamera();
  };

  const registerCard = (id: string, refs: CardRefs) => {
    cardRefs.set(id, refs);
    applyCard(id, refs);
    invalidate();
    return () => {
      cardRefs.delete(id);
    };
  };
  const registerArrow = (key: string, refs: ArrowRefs) => {
    arrowRefs.set(key, refs);
    const a = motion.arrowStates().find((s) => s.key === key);
    if (a) applyArrow(a, refs);
    invalidate();
    return () => {
      refs.tubeMesh.geometry?.dispose();
      refs.haloMesh?.geometry?.dispose();
      arrowRefs.delete(key);
    };
  };
  /** Structure-time color/glow change: rebuild that arrow's gradient. */
  const refreshArrow = (key: string) => {
    const refs = arrowRefs.get(key);
    const a = motion.arrowStates().find((s) => s.key === key);
    if (refs && a) {
      applyArrow(a, refs);
      invalidate();
    }
  };

  /* --- the one frame task ------------------------------------------------- */
  useTask(
    (delta) => {
      motion.step(delta * 1000);
      applyFrame();
    },
    { running: () => !motion.settled },
  );

  /* --- retarget + view targets -------------------------------------------- */
  $effect(() => {
    // Track only the inputs. Observing motion.settled here would retarget
    // every arrow when a camera tween finishes, even on an unchanged layout.
    const next = layout;
    const flow = viz.cardFlow;
    untrack(() => {
      setHovered(null);
      motion.setLayout(next, flow);
      if (motion.settled) {
        applyFrame();
        invalidate();
      }
    });
  });

  const rightInset = $derived(viz.rightInset);
  const stageW = $derived(Math.max(160, $size.width - viz.leftInset - rightInset));
  const stageH = $derived(Math.max(160, $size.height - 48));
  const fit = $derived(fitView(layout.bounds, stageW, stageH, viz.cardFlow));
  // Look-at center: the panel inset rides screen-x; the occupied-extent
  // cross center rides whichever world axis the rings extend along, so a
  // one-sided node balances instead of hugging the stage center.
  const cxTarget = $derived((rightInset - viz.leftInset) / 2 / fit.zoom + (viz.cardFlow === "h" ? fit.cross : 0));
  const cyTarget = $derived(viz.cardFlow === "v" ? fit.cross : 0);
  // The visible half-extent along the band axis (world units at the target
  // zoom): the motion store fades cards out BEFORE the screen edge and
  // surfaces the hidden remainder as overflow chips.
  const halfBandTarget = $derived(((viz.cardFlow === "v" ? stageW : stageH) / 2 - 24) / fit.zoom);
  $effect(() => {
    untrack(() => setHovered(null));
    motion.setViewTargets(fit.zoom, cxTarget, cyTarget);
    motion.setWindow(halfBandTarget);
    if (motion.settled) {
      applyFrame();
      invalidate();
    }
  });

  /* --- colors / titles (structure-time reactivity) ------------------------ */
  // Same central source as the graph: the applied theme's CSS vars
  // (themes.ts stops), re-read on every palette bump — never hardcoded.
  const themeVars = $derived.by(() => {
    void viz.paletteVersion;
    return viz.theme();
  });
  const NEUTRAL = $derived(themeVars.neutral);
  const INK = $derived(themeVars.ink);
  // A dir card wears its bundle's dominant concept type color (an empty
  // bundle stays neutral) — the same hue the legend gives those concepts.
  const bundleColor = (path: string): string => {
    const counts = new Map<string, number>();
    for (const n of viz.model.nodes) if (n.id.startsWith(path + "/")) counts.set(n.type, (counts.get(n.type) ?? 0) + 1);
    let best = "";
    for (const t of [...counts.keys()].sort()) if (counts.get(t)! > (counts.get(best) ?? 0)) best = t;
    return best ? viz.colorOf(best) : NEUTRAL;
  };
  // The KB root card (synthetic focus or ring-1 "root" entry) vs a bundle's
  // index card vs a concept card, by id shape: concepts win lookups outright.
  const isRoot = (r: RenderEntry) => r.id === "";
  const isBundle = (r: RenderEntry) => !isRoot(r) && !viz.model.byId[r.id];
  // Dark surface -> glow treatment on the lines, judged from the applied
  // theme's page color (same luminance rule the card faces use for ink).
  const GLOW = $derived(inkFor(themeVars.bg || "#ffffff") !== "#16181d");
  const colorFor = $derived.by(() => {
    void viz.paletteVersion;
    const m = new Map<string, string>();
    for (const r of motion.renderList) {
      const n = viz.model.byId[r.id];
      const color = n ? viz.colorOf(n.type) : isBundle(r) ? bundleColor(r.id) : NEUTRAL;
      m.set(r.id, GLOW || color === NEUTRAL ? color : burnInk(color));
    }
    return m;
  });
  // Concept cards read as type-colored outlines with page-ink text; the
  // structural cards (root and bundle indexes) are the solid slabs.
  const outlineFor = (r: RenderEntry): boolean => !isRoot(r) && !isBundle(r);
  const titleFor = (r: RenderEntry): string => {
    if (isRoot(r)) return viz.model.root?.title || viz.model.displayName;
    if (isBundle(r)) return viz.model.bundles[r.id]?.title || r.id + "/";
    return viz.model.byId[r.id]?.title ?? r.id;
  };
  const descFor = (r: RenderEntry): string => {
    if (r.kind !== "focus") return "";
    if (isRoot(r)) return viz.model.root?.desc ?? "";
    if (isBundle(r)) return viz.model.bundles[r.id]?.desc ?? "";
    return viz.model.byId[r.id]?.desc ?? "";
  };

  /* --- overflow chips ------------------------------------------------------ */
  /** Tuck the click target into the gutter on the focus side of ring 1.
   *  Rendering and picking share the same pose on both axes. */
  const chipPose = (o: Chip) => {
    const sign = o.lane === "in" ? 1 : -1;
    const cross =
      motion.flow === "v"
        ? sign * (BAND_Y[1] - (CARD_H + CHIP_H) / 2 - 12)
        : -sign * (BAND_X[1] - (CARD_W + CHIP_W) / 2 - 12);
    return cylPose(o.dir * (motion.window.fadeEnd - 40), cross, 6, motion.flow);
  };

  function chipAngle(dir: Chip["dir"]) {
    if (motion.flow === "v") return dir === 1 ? 0 : Math.PI;
    return dir === 1 ? -Math.PI / 2 : Math.PI / 2;
  }

  /* --- pointer machine: hover / click / drag ------------------------------ */
  const clickableKinds = new Set(["card", "dir", "root"]);
  const setHovered = (id: string | null) => {
    if (hovered === id) return;
    viz.hover = null;
    const prev = hovered;
    hovered = id;
    for (const affected of [prev, id]) {
      if (!affected) continue;
      const refs = cardRefs.get(affected);
      if (refs) applyCard(affected, refs);
    }
    invalidate();
  };

  $effect(() => {
    const el = renderer.domElement;
    const ndc = (cx: number, cy: number) => toNdc(cx, cy, el.getBoundingClientRect());
    const pick = (e: PointerEvent) => {
      if (!cam) return null;
      return pickCard3(ndc(e.clientX, e.clientY), cam, motion.pickItems());
    };
    // Overflow chips are hit-tested separately (they are not cards): a
    // click pages the band toward that edge instead of falling through to
    // the background handler and resetting the navigation.
    const pickChip = (e: PointerEvent): Chip | null => {
      if (!cam || !motion.overflow.length) return null;
      const items = motion.overflow.map((o) => {
        const p = chipPose(o);
        return { id: o.key, kind: "card" as const, pos: p.pos, quat: p.quat, w: CHIP_W, h: CHIP_H, opacity: 1 };
      });
      const hit = pickCard3(ndc(e.clientX, e.clientY), cam, items);
      return hit == null ? null : (motion.overflow.find((o) => o.key === hit) ?? null);
    };
    // Which scrollable band the pointer is over: intersect the pointer ray
    // with the z=0 stage plane (exact for any camera pose, unlike a plain
    // unproject) and classify by the cross coordinate.
    const ray = new THREE.Raycaster();
    const sideAt = (cx: number, cy: number): "in" | "out" | null => {
      if (!cam) return null;
      const n = ndc(cx, cy);
      ray.setFromCamera(new THREE.Vector2(n.x, n.y), cam);
      const tZ = -ray.ray.origin.z / ray.ray.direction.z;
      const wx = ray.ray.origin.x + ray.ray.direction.x * tZ;
      const wy = ray.ray.origin.y + ray.ray.direction.y * tZ;
      const cross = motion.flow === "v" ? wy : wx;
      const inSign = motion.flow === "v" ? 1 : -1; // in-band: above (v) / left (h)
      if (cross * inSign > 60) return "in";
      if (cross * inSign < -60) return "out";
      return null;
    };
    let press: { x: number; y: number } | null = null;
    let dragSide: "in" | "out" | null = null;
    let dragging = false;
    let last = { x: 0, y: 0 };

    const down = (e: PointerEvent) => {
      if (e.button !== 0) return;
      setHovered(null);
      press = { x: e.clientX, y: e.clientY };
      last = { x: e.clientX, y: e.clientY };
      dragSide = sideAt(e.clientX, e.clientY);
    };
    const move = (e: PointerEvent) => {
      if (press && !dragging && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 4) {
        dragging = true;
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          /* no active pointer */
        }
        setHovered(null);
        if (dragSide) el.style.cursor = "grabbing";
      }
      if (dragging) {
        if (dragSide) {
          // Direct manipulation: the band's content follows the pointer.
          const zoom = cam?.zoom ?? 1;
          const worldD = motion.flow === "v" ? (e.clientX - last.x) / zoom : -(e.clientY - last.y) / zoom;
          motion.scrollBy(dragSide, -worldD);
          applyFrame();
          invalidate();
        }
        last = { x: e.clientX, y: e.clientY };
        return;
      }
      if (!motion.settled) return; // hover disabled mid-animation
      const id = pick(e);
      // id may be the root card's "" — null-check, never truthiness.
      const c = id != null ? motion.renderList.find((r) => r.id === id) : null;
      const changed = hovered !== id;
      setHovered(c && clickableKinds.has(c.kind) ? id : null);
      if (changed && c?.w === MARKER_SIZE && cam && e.pointerType !== "touch") {
        const pos = motion.pose(c.id);
        if (pos) {
          const p = pos.clone().project(cam);
          const rect = el.getBoundingClientRect();
          const vertical = motion.flow === "v";
          const cx = ((p.x + 1) * rect.width) / 2;
          const cy = ((1 - p.y) * rect.height) / 2;
          const left = cx > (rect.width + viz.leftInset - viz.rightInset) / 2;
          const above = cy > rect.height / 2;
          const gap = (MARKER_SIZE * cam.zoom) / 2 + 8;
          const x = vertical ? cx : cx + (left ? -gap : gap);
          const y = vertical ? cy + (above ? -gap : gap) : cy;
          const room = left ? x - viz.leftInset : rect.width - viz.rightInset - x;
          viz.hover = {
            x,
            y,
            left,
            above,
            room,
            title: titleFor(c),
            type: viz.model.byId[c.id]?.type ?? (isRoot(c) ? "Index" : "Bundle"),
          };
        }
      }
      el.style.cursor = hovered != null || pickChip(e) ? "pointer" : sideAt(e.clientX, e.clientY) ? "grab" : "default";
    };
    const up = (e: PointerEvent) => {
      const wasDragging = dragging;
      dragging = false;
      dragSide = null;
      if (wasDragging) {
        try {
          el.releasePointerCapture(e.pointerId);
        } catch {
          /* no active pointer */
        }
        el.style.cursor = "default";
        press = null;
        return; // a drag never selects
      }
      if (!press || e.button !== 0) return;
      press = null;
      const chip = pickChip(e);
      if (chip) {
        motion.scrollBy(chip.lane, chip.dir * motion.window.fadeEnd);
        applyFrame();
        invalidate();
        return;
      }
      const id = pick(e);
      // The root card's id is "" (falsy): null-check, or its clicks — and
      // clicks on the root FOCUS card — misroute into the background branch.
      if (id == null) {
        viz.clearSelection();
        return;
      }
      const r = motion.renderList.find((x) => x.id === id);
      if (r?.kind === "dir") viz.focusBundle(id);
      else if (r?.kind === "root") viz.clearSelection();
      else if (r?.kind === "card") viz.selectConcept(id, false);
    };
    const leave = () => setHovered(null);
    const cancel = () => {
      leave();
      press = null;
      dragging = false;
      dragSide = null;
      el.style.cursor = "default";
    };
    const wheel = (e: WheelEvent) => {
      const side = sideAt(e.clientX, e.clientY);
      if (!side) return;
      e.preventDefault();
      leave();
      const zoom = cam?.zoom ?? 1;
      // Dominant wheel axis drives the band; trackpad horizontal swipes map
      // naturally in vertical flow.
      const raw = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      motion.scrollBy(side, raw / zoom);
      applyFrame();
      invalidate();
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", cancel);
    el.addEventListener("pointerleave", leave);
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", cancel);
      el.removeEventListener("pointerleave", leave);
      leave();
      el.removeEventListener("wheel", wheel);
      el.style.cursor = "default";
    };
  });

  /* --- automation handle --------------------------------------------------- */
  $effect(() => {
    const okf = (window as unknown as { __okf?: Record<string, unknown> }).__okf;
    if (!okf) return;
    okf.cards = {
      get layout() {
        return layout;
      },
      get settled() {
        return motion.settled;
      },
      get progress() {
        return motion.progress;
      },
      get scroll() {
        return { ...motion.scroll };
      },
      scrollBy: (side: "in" | "out", d: number) => {
        motion.scrollBy(side, d);
        applyFrame();
        invalidate();
      },
      get overflow() {
        return motion.overflow.map((o) => ({ ...o }));
      },
      get tubeBuilds() {
        return tubeBuilds;
      },
      get zoom() {
        return motion.view.zoom;
      },
      /** Live face-texture count — the lazy-texture bound under test. */
      get faceCount() {
        return [...cardRefs.values()].filter((r) => r.hasFace()).length;
      },
      /** Actual local mesh sizes, before the shared hover and aperture scale. */
      solidSize: (id: string) => {
        const refs = cardRefs.get(id);
        if (!refs?.boxMesh.visible || !refs.group.visible) return null;
        const face = refs.faceMesh.scale;
        const box = refs.boxMesh.scale;
        return { face: [face.x, face.y], backing: [box.x, box.y] };
      },
      pose: (id: string) => {
        const p = motion.pose(id);
        return p ? { x: p.x, y: p.y, z: p.z } : null;
      },
      /** Live card center in client px, for automation clicks. */
      project: (id: string) => {
        const p = motion.pose(id);
        if (!p || !cam) return null;
        const v = p.clone().project(cam);
        const r = renderer.domElement.getBoundingClientRect();
        return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
      },
      /** Overflow chips with their client-px centers, for automation clicks. */
      chips: () => {
        if (!cam) return [];
        const r = renderer.domElement.getBoundingClientRect();
        return motion.overflow.map((o) => {
          const v = chipPose(o).pos.clone().project(cam!);
          return { ...o, x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
        });
      },
    };
    return () => {
      delete okf.cards;
    };
  });

  // Startup marks when cards is the initial view (paused graph never
  // composites; --perf waits on viz:interactive).
  $effect(() => {
    if (performance.getEntriesByName("viz:interactive").length) return;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        mark("viz:first-frame");
        mark("viz:interactive");
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  });
</script>

<T.OrthographicCamera makeDefault bind:ref={cam} position={[EYE.x, EYE.y, EYE.z]} near={0.1} far={6000} />

{#each motion.renderList as r (r.id)}
  <Card
    entry={r}
    bg={colorFor.get(r.id) ?? NEUTRAL}
    title={r.w === MARKER_SIZE ? "" : titleFor(r)}
    desc={descFor(r)}
    focusFlow={r.kind === "focus" ? viz.cardFlow : undefined}
    outline={r.w === MARKER_SIZE || outlineFor(r)}
    ink={INK}
    {registerCard}
  />
{/each}
{#each motion.arrowList as a (a.key)}
  <ElbowArrow
    arrowKey={a.key}
    twoWay={a.twoWay}
    fromColor={colorFor.get(a.fromId) ?? NEUTRAL}
    toColor={colorFor.get(a.toId) ?? NEUTRAL}
    glow={GLOW}
    {registerArrow}
    {refreshArrow}
  />
{/each}
{#each motion.overflow as o (o.key)}
  {const { pos, quat } = $derived(chipPose(o))}
  <OverflowChip count={o.count} angle={chipAngle(o.dir)} {pos} {quat} bg={themeVars.bg} ink={INK} />
{/each}
