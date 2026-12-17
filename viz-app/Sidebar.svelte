<script lang="ts">
  import ConceptList from "./ConceptList.svelte";
  import PhoneSettings from "./PhoneSettings.svelte";
  import PhoneFilters from "./PhoneFilters.svelte";
  import Legend from "./Legend.svelte";
  import Search from "./Search.svelte";
  import Results from "./Results.svelte";
  import type { VizState } from "./state.svelte";
  const { viz }: { viz: VizState } = $props();
  let filters = $state(false);
  const active = $derived(viz.hidden.size + Object.values(viz.facetSel).filter((s) => s !== "all").length);
  let scroller = $state<HTMLElement>();
  $effect(() => {
    const query = viz.query.trim();
    const saved = viz.searchPosition;
    if (saved.query !== query) {
      saved.query = query;
      saved.top = 0;
    }
    if (scroller) scroller.scrollTop = saved.top;
  });
</script>

<aside id="side" aria-label="Explore">
  <div class="top">
    <div class:phone-heading={viz.phone}
      ><div>
        <h1 title={viz.model.displayName}>{viz.model.displayName}</h1>
        <div id="counts"
          >{viz.model.nodes.length} concepts <span>·</span> {viz.model.edges.length.toLocaleString()} links</div
        >
      </div>{#if viz.phone}<PhoneSettings {viz} />{/if}</div
    >
    {#if viz.phone}
      <PhoneFilters {viz} />
    {:else}
      <Search {viz} />
      <div class="actions">
        <button
          class="filters"
          class:active={filters || active > 0}
          aria-expanded={filters}
          onclick={() => (filters = !filters)}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-linejoin="round"
            stroke-width="1.5"
            aria-hidden="true"><path d="M1.5 3h13L9.5 8.5V13l-3 1V8.5Z" /></svg
          >
          Filters{#if active}<b>{active}</b>{/if}<svg
            width="12"
            height="12"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            aria-hidden="true"><path d={filters ? "M3 10l5-5 5 5" : "M3 6l5 5 5-5"} /></svg
          ></button
        >
        {#if active}<button class="reset" onclick={() => viz.resetFilters()}>Reset</button>{/if}
        <small aria-live="polite"
          >{viz.query.trim() ? `${viz.searchHits.length} results` : `${viz.visibleSorted.length} shown`}</small
        >
      </div>
    {/if}
  </div>
  {#if filters && !viz.phone}
    <section id="filters" aria-label="Filter concepts">
      {#each viz.model.facets as facet (facet.name)}
        <label
          >{facet.name}<select
            value={viz.facetSel[facet.name]}
            onchange={(e) => viz.setFacet(facet.name, e.currentTarget.value)}
          >
            <option value="all">All</option>{#each facet.values as v}<option value={v}>{v}</option>{/each}
          </select></label
        >
      {/each}
      <Legend {viz} />
    </section>
  {/if}
  <div
    class="scroll"
    bind:this={scroller}
    onscroll={(e) => {
      if (viz.searchPosition.query) viz.searchPosition.top = e.currentTarget.scrollTop;
    }}
  >
    {#if viz.query.trim()}<Results {viz} />{:else}<ConceptList {viz} />{/if}
  </div>
</aside>

<style>
  #side {
    position: absolute;
    top: var(--toolbar-h, 0px);
    left: 0;
    bottom: 0;
    width: min(280px, 100%);
    border-right: 1px solid var(--grid);
    background: var(--surface-1);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    z-index: 2;
  }
  .top {
    flex: none;
    padding: 1rem 0.875rem 0.375rem;
  }
  .phone-heading {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 46px;
    gap: 8px;
  }
  h1 {
    font-size: var(--text-base);
    font-weight: 650;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  #counts {
    font-size: var(--text-xs);
    color: var(--ink-2);
    margin: 2px 0 14px;
  }
  #counts span {
    padding: 0 3px;
    color: var(--ink-muted);
  }
  .actions,
  button,
  label {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .actions {
    margin-top: 8px;
    min-height: 30px;
    flex-wrap: wrap;
  }
  button {
    background: none;
    color: var(--ink-2);
    font: 500 var(--text-xs) system-ui;
    border: none;
    cursor: pointer;
    padding: 6px 4px;
    border-radius: 5px;
  }
  button:hover {
    background: var(--grid);
  }
  button.active,
  .reset {
    color: var(--link);
  }
  small {
    margin-left: auto;
    color: var(--ink-2);
    font-size: var(--text-caption);
    font-variant-numeric: tabular-nums;
  }
  #filters {
    padding: 4px 14px 10px;
    max-height: 42%;
    overflow: auto;
    overscroll-behavior: contain;
  }
  label {
    justify-content: space-between;
    color: var(--ink-2);
    font-size: var(--text-xs);
    text-transform: capitalize;
    margin: 0 0 8px;
  }
  select {
    width: 130px;
    max-width: 60%;
    background: var(--page);
    color: var(--ink-1);
    border: 1px solid var(--grid);
    border-radius: 6px;
    font: inherit;
    padding: 5px 7px;
  }
  #filters :global(.leg-head) {
    padding: 6px 0;
  }
  .scroll {
    min-height: 0;
    flex: 1;
    overflow: auto;
    padding: 0 9px 12px;
    overscroll-behavior: contain;
  }
  .scroll :global(.tnode) {
    min-width: 0;
  }
  @media (max-width: 899px) {
    #side {
      width: min(340px, 100%);
      box-shadow: 6px 0 22px #0002;
    }
  }
  @media (max-width: 600px) {
    #side {
      width: 100%;
      border-right: 0;
      box-shadow: none;
    }
  }
</style>
