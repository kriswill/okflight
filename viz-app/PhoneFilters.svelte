<script lang="ts">
  import PhoneSheet from "./PhoneSheet.svelte";
  import Search from "./Search.svelte";
  import type { VizState } from "./state.svelte";
  const { viz }: { viz: VizState } = $props();
  let sheet: PhoneSheet;
  let choices: HTMLDivElement;
  const types = $derived(viz.model.allTypes);
  const included = $derived(viz.hidden.size ? types.filter((t) => !viz.hidden.has(t)) : []);
  const appliedFacets = $derived(Object.entries(viz.facetSel).filter(([, v]) => v !== "all"));
  const active = $derived(!!viz.hidden.size || viz.facetActive);
  const searching = $derived(!!viz.query.trim());
  const visible = $derived(searching ? viz.searchHits.length : viz.visibleSorted.length);
  const label = (v: string) => (v === "macos" ? "macOS" : v === "linux" ? "Linux" : v);
  const without = (chosen: string[]) => (chosen.length ? types.filter((t) => !chosen.includes(t)) : []);
  let chosen = $state<string[]>([]);
  let facets = $state<Record<string, string>>({});
  let open = $state(false);
  const count = $derived(open ? viz.previewCount(without(chosen), facets) : visible);
  function show() {
    chosen = [...included];
    facets = { ...viz.facetSel };
    open = true;
    sheet.showModal();
    choices.scrollTop = 0;
  }
  function apply() {
    viz.applyFilters(without(chosen), facets);
    sheet.close();
  }
</script>

<div class="search-row">
  <Search {viz} />
  <button class="filters" class:active aria-label="Filters" aria-haspopup="dialog" aria-expanded={open} onclick={show}>
    <svg
      viewBox="0 0 24 24"
      width="21"
      height="21"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      aria-hidden="true"
      ><path d="M3 7h4m6 0h8M3 17h8m6 0h4" /><circle cx="10" cy="7" r="3" /><circle cx="14" cy="17" r="3" /></svg
    >
  </button>
</div>
{#if active}
  <div class="applied">
    {#each appliedFacets as [name, value]}
      <button aria-label={`Remove ${name}: ${value}`} onclick={() => viz.setFacet(name, "all")}>{label(value)} ×</button
      >
    {/each}
    {#each included as t}
      <button
        aria-label={`Remove ${t}`}
        onclick={() => viz.applyFilters(without(included.filter((v) => v !== t)), viz.facetSel)}
        ><i style:background={viz.colorOf(t)}></i>{t} ×</button
      >
    {/each}
    {#if viz.hidden.size && !included.length}<button onclick={() => viz.showAllTypes()}>No types ×</button>{/if}
  </div>
{/if}
<div class="count" aria-live="polite">{visible} {searching ? (visible === 1 ? "result" : "results") : "shown"}</div>
<PhoneSheet
  bind:this={sheet}
  title="Filters"
  cancel
  action="Reset"
  onaction={() => {
    chosen = [];
    facets = {};
  }}
  onclose={() => (open = false)}
>
  <div class="choices" bind:this={choices}>
    {#each viz.model.facets as facet}
      <h3>{facet.name}</h3>
      <div class="segments" role="group" aria-label={facet.name}>
        {#each ["all", ...facet.values] as value}
          <button aria-pressed={(facets[facet.name] ?? "all") === value} onclick={() => (facets[facet.name] = value)}
            >{value === "all" ? "All" : label(value)}</button
          >
        {/each}
      </div>
    {/each}
    <h3>Document types</h3>
    <p>Choose one or more. Leave empty to show all.</p>
    <div class="chips">
      {#each types as t}
        {@const checked = chosen.includes(t)}
        <button
          aria-pressed={checked}
          style:--dot={viz.colorOf(t)}
          onclick={() => (chosen = checked ? chosen.filter((v) => v !== t) : [...chosen, t])}
        >
          <span class="mark" aria-hidden="true"
            >{#if checked}✓{:else}<i style:background="var(--dot)"></i>{/if}</span
          >{t}
        </button>
      {/each}
    </div>
  </div>
  <footer
    ><button class="apply" onclick={apply} aria-live="polite"
      >Show {count} {searching ? (count === 1 ? "result" : "results") : count === 1 ? "document" : "documents"}</button
    ></footer
  >
</PhoneSheet>

<style>
  .search-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 46px;
    gap: 8px;
  }
  button {
    font: 500 var(--text-md) system-ui;
    min-height: 44px;
    min-width: 44px;
    color: var(--ink-1);
    background: none;
    border: 0;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    border-radius: 10px;
  }
  .filters,
  .applied button,
  .chips button {
    border: 1px solid var(--grid);
    background: var(--page);
  }
  .filters.active {
    color: var(--link);
    border-color: currentColor;
  }
  .count,
  p {
    color: var(--ink-2);
    font-size: var(--text-sm);
    margin: 8px 0 2px;
  }
  .applied {
    display: flex;
    gap: 6px;
    overflow-x: auto;
    margin-top: 8px;
  }
  .applied button {
    flex: none;
    white-space: nowrap;
    padding: 0 8px;
    gap: 5px;
    border-radius: 22px;
  }
  i {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    flex: none;
  }
  .choices {
    padding: 0 16px 18px;
    overflow: auto;
    overscroll-behavior: contain;
  }
  h3 {
    font-size: var(--text-base);
    margin: 18px 0 8px;
  }
  h3::first-letter {
    text-transform: uppercase;
  }
  p {
    margin: 0 0 12px;
  }
  .segments,
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .segments {
    padding: 3px;
    background: var(--page);
    border: 1px solid var(--grid);
    border-radius: 12px;
    gap: 2px;
  }
  .segments button {
    flex: 1;
    overflow-wrap: anywhere;
  }
  .segments button[aria-pressed="true"] {
    background: var(--surface-1);
    color: var(--link);
    box-shadow: 0 1px 4px #0002;
  }
  .mark {
    display: grid;
    place-items: center;
    width: 14px;
    flex: none;
  }
  .chips button {
    border-radius: 22px;
    padding: 0 13px;
    max-width: 100%;
    overflow-wrap: anywhere;
  }
  .chips button[aria-pressed="true"] {
    background: color-mix(in srgb, var(--dot) var(--selection-tint), var(--surface-1));
    border-color: var(--dot);
  }
  footer {
    padding: 12px 16px calc(12px + env(safe-area-inset-bottom, 0px));
    border-top: 1px solid var(--grid);
  }
  .apply {
    width: 100%;
    min-height: 48px;
    background: var(--link);
    color: var(--page);
    font-weight: 650;
    font-size: var(--text-base);
  }
</style>
