<script lang="ts">
  import type { Component } from "svelte";
  import AboutBadge from "./AboutBadge.svelte";
  import DetailPanel from "./DetailPanel.svelte";
  import type { VizState } from "./state.svelte";
  import { SIDEBAR_W } from "./gl/viewShift";
  import ThemeToggle from "./ThemeToggle.svelte";
  import Tooltip from "./Tooltip.svelte";

  interface Props {
    viz: VizState;
    /** The GL stage (graph + cards), injected from main.ts — a seam: the
     *  Threlte subtree must never enter the bun-test module graph. */
    gl?: Component<{ viz: VizState; onSceneReady?: () => void; onFirstFrame?: () => void }>;
    onSceneReady?: () => void;
    onFirstFrame?: () => void;
  }

  const { viz, gl: GL, onSceneReady, onFirstFrame }: Props = $props();

  let el = $state<HTMLElement | null>(null);
  // clientWidth is not a signal — the window resize listener below bumps this
  // so width-derived state (panel width in DetailPanel, the theme toggle's
  // offset) re-reads it. The GL stage sizes itself off the canvas instead.
  let resizeSeq = $state(0);
  // Leave room for both bottom controls between the sidebar and panel.
  const inlineTheme = $derived.by(() => {
    void resizeSeq;
    if (!el || (viz.sel.kind === "none" && !viz.cardsIndexDoc)) return false;
    const width = el.clientWidth;
    return width - SIDEBAR_W - viz.panelPx(width) < 220;
  });
</script>

<svelte:window onresize={() => resizeSeq++} />

<main id="stage" bind:this={el}>
  {#if GL}
    <div id="gl-host"><GL {viz} {onSceneReady} {onFirstFrame} /></div>
  {/if}
  <Tooltip {viz} />
  <DetailPanel {viz} stageEl={el} {resizeSeq} {inlineTheme} />
  {#if !inlineTheme}<ThemeToggle {viz} stageEl={el} {resizeSeq} />{/if}
  <AboutBadge {viz} />
</main>

<style>
  #stage {
    /* Full-bleed: the sidebar and detail panel overlay this rather than
       sharing a grid track, so the GL scene always has the whole viewport
       to frame. */
    position: absolute;
    inset: 0;
    overflow: hidden;
  }
  #gl-host {
    position: absolute;
    inset: 0;
  }
</style>
