<script lang="ts">
  import type { VizState } from "./state.svelte";
  const { viz }: { viz: VizState } = $props();
</script>

<div class="find">
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-linecap="round"
    stroke-width="2"
    aria-hidden="true"><circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" /></svg
  >
  <input
    id="q"
    type="search"
    placeholder="Search this bundle"
    aria-label="Search all notes, tags, paths and documents"
    title="Search titles, tags, Markdown, metadata and documents"
    bind:value={viz.query}
    onkeydown={(e) => {
      if (e.key === "Enter" && !e.isComposing && viz.searchHits[0]) {
        e.preventDefault();
        viz.openHit(viz.searchHits[0], "search");
      } else if (e.key === "Escape") {
        if (viz.query) {
          e.preventDefault();
          viz.query = "";
        } else e.currentTarget.blur();
      }
    }}
  />
  {#if !viz.query}<kbd>/</kbd>{/if}
</div>

<style>
  .find {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 9px;
    min-height: 2.25rem;
    border-radius: 8px;
    border: 1px solid var(--baseline);
    background: var(--page);
    color: var(--ink-muted);
  }
  .find:focus-within {
    outline: 2px solid color-mix(in srgb, var(--link) 40%, transparent);
    border-color: var(--link);
  }
  #q {
    flex: 1;
    min-width: 0;
    padding: 0;
    outline: 0;
    border: none;
    background: none;
    font: inherit;
    font-size: var(--text-sm);
    color: var(--ink-1);
  }
  kbd {
    border: 1px solid var(--grid);
    padding: 0 5px;
    border-radius: 4px;
    font: var(--text-xs)/1.5 monospace;
  }
  @media (max-width: 600px) {
    .find {
      position: relative;
      padding: 0;
    }
    .find svg {
      position: absolute;
      left: 10px;
      pointer-events: none;
    }
    #q {
      min-height: 44px;
      padding: 0 10px 0 34px;
      font-size: max(16px, 1rem);
    }
    kbd {
      display: none;
    }
  }
</style>
