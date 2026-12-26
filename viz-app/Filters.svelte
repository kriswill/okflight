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
  const groups = $derived.by(() => {
    const { groupOrder, groupTypes } = viz.model;
    if (!groupOrder.length) return [{ name: "", members: options }];
    const grouped = groupOrder.map((name) => ({ name, members: options.filter((t) => groupTypes[name]!.includes(t)) }));
    const rest = options.filter((t) => !grouped.some((g) => g.members.includes(t)));
    if (rest.length) grouped.push({ name: "", members: rest });
    return grouped;
  });
  const included = $derived(viz.hidden.size ? types.filter((t) => !viz.hidden.has(t)) : []);
  const appliedFacets = $derived(Object.entries(viz.facetSel).filter(([, v]) => v !== "all"));
  const active = $derived(!!viz.hidden.size || viz.facetActive);
  const searching = $derived(!!viz.query.trim());
  const visible = $derived(searching ? viz.searchHits.length : viz.visibleSorted.length);
  const label = (v: string) => (v === "macos" ? "macOS" : v === "linux" ? "Linux" : v);
  const without = (chosen: string[]) => (chosen.length ? types.filter((t) => !chosen.includes(t)) : []);
  // Store exclusions, not positive choices: old links may hide every type.
  let draftHidden = $state<string[]>([]);
  const chosen = $derived(
    viz.phone ? (draftHidden.length ? types.filter((t) => !draftHidden.includes(t)) : []) : included,
  );
  const noneVisible = $derived(!chosen.length && (viz.phone ? draftHidden.length > 0 : viz.hidden.size > 0));
  let open = $state(false);
  let openedOnPhone = false;
  let openedAt = 0;
  $effect(() => {
    // A draft belongs to the URL and interaction mode in which it was opened.
    if (open && (viz.phone !== openedOnPhone || (viz.phone && openedAt !== viz.navigationSeq))) sheet.close();
  });
  let draftFacets = $state<Record<string, string>>({});
  const facets = $derived(viz.phone ? draftFacets : viz.facetSel);
  const count = $derived(open ? viz.previewCount(draftHidden, facets) : visible);
  function show() {
    openedOnPhone = viz.phone;
    openedAt = viz.navigationSeq;
    draftHidden = [...viz.hidden];
    draftFacets = { ...viz.facetSel };
    open = true;
    sheet.showModal();
    choices.scrollTop = 0;
  }
  function reset() {
    if (!viz.phone) return viz.resetFilters();
    draftHidden = [];
    draftFacets = {};
  }
  function toggle(members: string[], solo = false) {
    const selected = new Set(chosen);
    const all = members.every((t) => selected.has(t));
    if (solo) {
      const alone = all && selected.size === members.length;
      selected.clear();
      if (!alone) for (const t of members) selected.add(t);
    } else {
      for (const t of members) all ? selected.delete(t) : selected.add(t);
    }
    const hidden = without([...selected]);
    if (viz.phone) draftHidden = hidden;
    else viz.applyFilters(hidden, viz.facetSel);
  }
  function apply() {
    viz.applyFilters(draftHidden, facets);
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
    class={["filters", { active }]}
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
    <h3 title="Select types to include. Clear the last selection to show all.">Document types</h3>
    {#if noneVisible}<p>All types hidden. Choose a type or reset to show all.</p>
    {:else if viz.phone}<p>Choose one or more. Leave empty to show all.</p>{/if}
    {#each groups as group}
      {#if group.name}
        {const selected = $derived(group.members.filter((t) => chosen.includes(t)).length)}
        <button
          class="type-group"
          aria-pressed={selected === 0 ? false : selected === group.members.length ? true : "mixed"}
          title={`${selected === group.members.length ? "Remove" : "Include"} ${group.name} types · Alt-click to isolate. Clear the last selection to show all.`}
          onclick={(e) => toggle(group.members, e.altKey)}>{group.name}</button
        >
      {/if}
      <div class="chips" style:--rows={Math.max(1, Math.ceil(group.members.length / 2))}>
        {#each group.members as t (t)}
          {const checked = $derived(chosen.includes(t))}
          {const matches = $derived(!viz.phone && open ? (viz.availableByType.get(t) ?? 0) : null)}
          <button
            data-type={t}
            class={{ empty: matches === 0 && !checked }}
            aria-pressed={checked}
            style:--dot={viz.colorOf(t)}
            onclick={() => toggle([t])}
          >
            <span class="mark" aria-hidden="true"
              >{#if checked}✓{:else}<i style:background="var(--dot)"></i>{/if}</span
            >{t}
            {#if matches !== null}<span class="type-count">{matches}</span>{/if}
          </button>
        {/each}
      </div>
    {/each}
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
  .type-group {
    width: 100%;
    justify-content: flex-start;
    gap: 8px;
    padding: 0 6px;
    color: var(--ink-2);
    font-weight: 600;
  }
  .type-group::before {
    content: "";
    height: 12px;
    width: 12px;
    border-radius: 3px;
    box-shadow: inset 0 0 0 1px var(--ink-muted);
  }
  .type-group[aria-pressed="true"]::before {
    background: var(--link);
    box-shadow: none;
  }
  .type-group[aria-pressed="mixed"]::before {
    background: linear-gradient(var(--link), var(--link)) center / 8px 2px no-repeat;
  }
  .type-group:hover {
    background: var(--page);
  }
  .chips + .type-group {
    margin-top: 6px;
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
