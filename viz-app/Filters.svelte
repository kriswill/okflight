<script lang="ts">
  import Flyout from "./Flyout.svelte";
  import Search from "./Search.svelte";
  import type { VizState } from "./state.svelte";
  const { viz }: { viz: VizState } = $props();
  let sheet: Flyout;
  let trigger = $state<HTMLButtonElement>();
  let choices: HTMLDivElement;
  const types = $derived(viz.model.allTypes);
  const options = $derived(viz.phone ? types : [...types].sort((a, b) => a.localeCompare(b)));
  const included = $derived(viz.hidden.size ? types.filter((t) => !viz.hidden.has(t)) : []);
  const appliedFacets = $derived(Object.entries(viz.facetSel).filter(([, v]) => v !== "all"));
  const active = $derived(!!viz.hidden.size || viz.facetActive);
  const searching = $derived(!!viz.query.trim());
  const visible = $derived(searching ? viz.searchHits.length : viz.visibleSorted.length);
  const label = (v: string) => (v === "macos" ? "macOS" : v === "linux" ? "Linux" : v);
  const without = (chosen: string[]) => (chosen.length ? types.filter((t) => !chosen.includes(t)) : []);
  let draftTypes = $state<string[]>([]);
  const chosen = $derived(viz.phone ? draftTypes : included);
  let draftFacets = $state<Record<string, string>>({});
  const facets = $derived(viz.phone ? draftFacets : viz.facetSel);
  let open = $state(false);
  const count = $derived(open ? viz.previewCount(without(chosen), facets) : visible);
  function show() {
    draftTypes = [...included];
    draftFacets = { ...viz.facetSel };
    open = true;
    sheet.showModal();
    choices.scrollTop = 0;
  }
  function reset() {
    if (!viz.phone) return viz.resetFilters();
    draftTypes = [];
    draftFacets = {};
  }
  function toggleType(t: string) {
    const next = chosen.includes(t) ? chosen.filter((v) => v !== t) : [...chosen, t];
    if (viz.phone) draftTypes = next;
    else viz.applyFilters(without(next), viz.facetSel);
  }
  function apply() {
    viz.applyFilters(without(chosen), facets);
    sheet.close();
  }
</script>

{#snippet resetLabel()}
  <span class="reset-label"
    ><svg
      viewBox="0 0 24 24"
      width="15"
      height="15"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"><path d="M3 4v6h6M3.5 10a8.5 8.5 0 1 1 1.7 7.4" /></svg
    >Reset</span
  >
{/snippet}
<div class="search-row">
  <Search {viz} />
  <button
    bind:this={trigger}
    title="Filters"
    class="filters"
    class:active
    aria-label="Filters"
    aria-haspopup="dialog"
    aria-expanded={open}
    onclick={show}
  >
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
<div class="summary">
  <div class="count" aria-live="polite">{visible} {searching ? (visible === 1 ? "result" : "results") : "shown"}</div>
  {#if !viz.phone && active}<button class="reset" onclick={() => viz.resetFilters()}>{@render resetLabel()}</button
    >{/if}
</div>
<Flyout
  bind:this={sheet}
  title="Filters"
  anchor={trigger}
  onleading={() => sheet.close()}
  action={viz.phone ? "Reset" : undefined}
  onaction={reset}
  onclose={() => (open = false)}
>
  {#snippet leading()}Cancel{/snippet}
  <div class="choices" bind:this={choices}>
    {#if !viz.phone}<button class="reset" onclick={reset}>{@render resetLabel()}</button>{/if}
    {#each viz.model.facets as facet}
      <h3>{facet.name}</h3>
      <div class="segments" role="group" aria-label={facet.name}>
        {#each ["all", ...facet.values] as value}
          <button
            aria-pressed={(facets[facet.name] ?? "all") === value}
            onclick={() => (viz.phone ? (draftFacets[facet.name] = value) : viz.setFacet(facet.name, value))}
            >{value === "all" ? "All" : label(value)}</button
          >
        {/each}
      </div>
    {/each}
    <h3>Document types</h3>
    {#if viz.phone}<p>Choose one or more. Leave empty to show all.</p>{/if}
    <div class="chips" style:--rows={Math.max(1, Math.ceil(options.length / 2))}>
      {#each options as t (t)}
        {@const checked = chosen.includes(t)}
        {@const matches = !viz.phone && open ? (viz.availableByType.get(t) ?? 0) : null}
        <button
          class:empty={matches === 0 && !checked}
          aria-pressed={checked}
          style:--dot={viz.colorOf(t)}
          onclick={() => toggleType(t)}
        >
          <span class="mark" aria-hidden="true"
            >{#if checked}✓{:else}<i style:background="var(--dot)"></i>{/if}</span
          >{t}
          {#if matches !== null}<span class="type-count">{matches}</span>{/if}
        </button>
      {/each}
    </div>
  </div>
  {#if viz.phone}
    <footer
      ><button class="apply" onclick={apply} aria-live="polite"
        >Show {count}
        {searching ? (count === 1 ? "result" : "results") : count === 1 ? "document" : "documents"}</button
      ></footer
    >
  {/if}
</Flyout>

<style>
  .reset-label {
    display: flex;
    align-items: center;
    gap: 5px;
  }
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
  @media (min-width: 601px) {
    .search-row {
      grid-template-columns: minmax(0, 1fr) 36px;
      gap: 6px;
    }
    button {
      min-height: 32px;
      min-width: 0;
      font-size: var(--text-sm);
    }
    .filters {
      border-radius: 8px;
    }
    .filters svg {
      width: 18px;
      height: 18px;
    }
    .filters:hover,
    .filters[aria-expanded="true"] {
      color: var(--link);
      border-color: currentColor;
    }
    .summary {
      display: flex;
      align-items: center;
      justify-content: space-between;
      min-height: 30px;
      margin-top: 5px;
    }
    .count {
      margin: 0;
      font-size: var(--text-xs);
      font-variant-numeric: tabular-nums;
    }
    .reset {
      padding: 0 2px;
      min-height: 28px;
      color: var(--link);
    }
    .choices .reset {
      float: right;
      margin-top: 9px;
    }
    .segments,
    .chips {
      clear: both;
    }
    .reset:hover {
      text-decoration: underline;
    }
    .applied {
      flex-wrap: wrap;
      gap: 4px;
      max-height: min(100px, 18vh);
      overflow: auto;
    }
    .applied button {
      min-height: 28px;
      max-width: 100%;
      white-space: normal;
      overflow-wrap: anywhere;
      font-size: var(--text-xs);
    }
    .applied button:hover {
      border-color: var(--link);
    }
    .chips {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      grid-template-rows: repeat(var(--rows), auto);
      grid-auto-flow: column;
      gap: 2px 12px;
    }
    .chips button {
      min-height: 30px;
      padding: 0 5px;
      gap: 5px;
      text-align: left;
      justify-content: flex-start;
      border-color: transparent;
      background: transparent;
      border-radius: 6px;
    }
    .type-count {
      margin-left: auto;
      font-variant-numeric: tabular-nums;
      color: var(--ink-2);
    }
    .chips .empty:not(:hover, :focus-visible),
    .chips .empty:not(:hover, :focus-visible) .type-count {
      color: var(--ink-muted);
    }
    .chips .empty:not(:hover, :focus-visible) i {
      opacity: 0.45;
    }
    .chips button:hover {
      border-color: var(--dot);
    }
    .segments button:hover {
      color: var(--link);
    }
    h3 {
      margin: 14px 0 7px;
      font-size: var(--text-md);
    }
  }
</style>
