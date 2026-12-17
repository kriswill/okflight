<script lang="ts">
  import type { VizState } from "./state.svelte";

  const { viz }: { viz: VizState } = $props();
</script>

{#if viz.hover}
  {@const h = viz.hover}
  {#if "title" in h}
    <div
      id="tip"
      class="marker"
      class:left={h.left}
      class:above={h.above}
      style="left:{h.x}px; top:{h.y}px; max-width:min(320px, {h.room}px)"
    >
      <b>{h.title}</b><span class="t">{h.type}</span>
    </div>
  {:else}
    {@const n = viz.model.nodes[h.i]}
    <div id="tip" style="left:{viz.hover.x}px; top:{viz.hover.y}px">
      <b>{n.title}</b><span class="t">{n.type}</span>
      <div class="d">{n.desc}</div>
    </div>
  {/if}
{/if}

<style>
  #tip {
    position: absolute;
    pointer-events: none;
    max-width: 320px;
    background: var(--surface-1);
    border: 1px solid var(--grid);
    border-radius: 8px;
    padding: 8px 10px;
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.12);
    z-index: 3;
  }
  .marker {
    width: max-content;
    overflow-wrap: anywhere;
    font-size: var(--text-md);
  }
  .marker.left {
    translate: -100% 0;
  }
  .marker.above {
    transform: translateY(-100%);
  }
  #tip b {
    display: block;
  }
  #tip .t {
    color: var(--ink-muted);
    font-size: var(--text-xs);
  }
  #tip .d {
    color: var(--ink-2);
    font-size: var(--text-xs);
    margin-top: 3px;
  }
</style>
