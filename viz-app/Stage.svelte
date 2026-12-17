<script lang="ts">
  import type { Component } from "svelte";
  import DetailPanel from "./DetailPanel.svelte";
  import type { VizState } from "./state.svelte";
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
  // Re-read the panel width on resize; clientWidth itself is not reactive.
  let resizeSeq = $state(0);
</script>

<svelte:window onresize={() => resizeSeq++} />

<main id="stage" bind:this={el}>
  {#if GL}
    <div id="gl-host"><GL {viz} {onSceneReady} {onFirstFrame} /></div>
  {/if}
  <Tooltip {viz} />
  <div style:display={viz.panelOpen ? "contents" : "none"}><DetailPanel {viz} stageEl={el} {resizeSeq} /></div>
</main>

<style>
  #stage {
    /* Full-bleed: the sidebar and detail panel overlay this rather than
       sharing a grid track, so the GL scene always has the whole viewport
       to frame. */
    position: absolute;
    inset: var(--toolbar-h, 0px) 0 0;
    overflow: hidden;
  }
  #gl-host {
    background: var(--canvas);
    position: absolute;
    inset: 0;
  }
</style>
