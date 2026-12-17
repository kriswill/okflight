<script lang="ts">
  import type { VizState } from "./state.svelte";
  const { viz }: { viz: VizState } = $props();
  const terms = $derived(viz.query.trim().toLowerCase().split(/\s+/));
  function highlight(text: string) {
    const lower = text.toLowerCase();
    for (const t of terms) {
      const i = lower.indexOf(t);
      if (i >= 0) return [text.slice(0, i), text.slice(i, i + t.length), text.slice(i + t.length)];
    }
    return [text, "", ""];
  }
</script>

{#snippet highlighted(text: string)}{@const pieces = highlight(text)}{pieces[0]}{#if pieces[1]}<mark>{pieces[1]}</mark
    >{pieces[2]}{/if}{/snippet}
<nav id="results" aria-label="Bundle search results">
  {#if viz.excludedHits}<button onclick={() => viz.resetFilters()}>Show {viz.excludedHits} hidden by filters</button
    >{/if}
  {#each viz.searchHits as hit (hit.kind + ":" + hit.id)}
    <button
      class:current={hit.kind === "concept" && viz.selectedConcept?.id === hit.id}
      onclick={() => viz.openHit(hit)}
    >
      <small
        ><span style:background={hit.kind === "concept" ? viz.colorOf(hit.type) : "var(--ink-muted)"}
        ></span>{hit.type}</small
      >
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
  button:hover,
  button.current {
    background: var(--page);
    border-radius: 6px;
  }
  small {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--ink-2);
    font-size: var(--text-caption);
  }
  small span {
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
    background: color-mix(in srgb, var(--link) 26%, transparent);
    border-radius: 2px;
  }
  p {
    font-size: var(--text-sm);
    padding: 6px;
    overflow-wrap: anywhere;
  }
</style>
