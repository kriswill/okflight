<script lang="ts">
  import { sourceRange } from "./search";
  import type { VizState } from "./state.svelte";
  const { viz }: { viz: VizState } = $props();
  const terms = $derived(viz.query.trim().toLowerCase().split(/\s+/));
  function highlight(text: string) {
    const lower = text.toLowerCase();
    for (const t of terms) {
      const i = lower.indexOf(t);
      if (i >= 0) {
        const { start, end } = sourceRange(text, lower, i, t.length);
        return [text.slice(0, start), text.slice(start, end), text.slice(end)];
      }
    }
    return [text, "", ""];
  }
</script>

{#snippet highlighted(text: string)}
  {const [before, match, after] = $derived(highlight(text))}
  {before}{#if match}<mark>{match}</mark>{after}{/if}
{/snippet}
<nav id="results" aria-label="Bundle search results">
  {#if viz.excludedHits}<button onclick={() => viz.resetFilters()}>Show {viz.excludedHits} hidden by filters</button
    >{/if}
  {#each viz.searchHits as hit (hit.kind + ":" + hit.id)}
    <button
      style:--dot={hit.kind === "concept" ? viz.colorOf(hit.type) : "var(--ink-muted)"}
      class={{ current: hit.kind === "concept" && viz.selectedConcept?.id === hit.id }}
      data-hit={hit.kind + ":" + hit.id}
      onclick={(e) => viz.openHit(hit, e.detail === 0 ? "result" : "pointer")}
    >
      <small><span></span>{hit.type}</small>
      <strong>{@render highlighted(hit.title)}</strong>
      {#if hit.excerpt}<div>{@render highlighted(hit.excerpt)}</div>{/if}
    </button>
  {:else}
    <p>No results for “{viz.query.trim()}”.</p>
    <p
      >{viz.hidden.size || viz.facetActive
        ? "Try clearing the filters."
        : "Try fewer words or a different spelling."}</p
    >
  {/each}
</nav>

<style>
  button {
    display: block;
    width: 100%;
    text-align: left;
    padding: 10px 8px;
    background: none;
    border: 0;
    border-bottom: 1px solid var(--grid);
    color: var(--ink-1);
    font: inherit;
    font-size: var(--text-sm);
    cursor: pointer;
    overflow-wrap: anywhere;
  }
  button:hover:not(.current) {
    background: var(--row-hover);
    border-radius: 6px;
  }
  button.current {
    background: color-mix(in srgb, var(--dot) var(--selection-tint), var(--surface-1));
    border-radius: 6px;
  }
  small {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--ink-2);
    font-size: var(--text-caption);
  }
  button.current small span {
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--dot) 70%, var(--ink-1));
  }
  small span {
    background: var(--dot);
    height: 7px;
    width: 7px;
    border-radius: 50%;
  }
  strong {
    display: block;
    margin: 3px 0;
    font-weight: 600;
  }
  div {
    color: var(--ink-2);
    font-size: var(--text-xs);
    line-height: 1.45;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    overflow: hidden;
  }
  mark {
    color: var(--ink-1);
    background: color-mix(in srgb, #f2b544 34%, transparent);
    border-radius: 2px;
  }
  p {
    font-size: var(--text-sm);
    padding: 6px;
    overflow-wrap: anywhere;
  }
</style>
