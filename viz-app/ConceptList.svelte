<script lang="ts">
  import type { ConceptNode, ConceptTree } from "./data";
  import { encodeHash } from "./hash";
  import type { VizState } from "./state.svelte";

  const { viz }: { viz: VizState } = $props();

  const focusedId = $derived(viz.focusedConcept?.id ?? null);

  let nav: HTMLElement | null = $state(null);
  $effect(() => {
    if (!focusedId || !nav || viz.treeOrigin) return;
    // Reopening the same tree should not yank the saved viewport back to the pin.
    if (viz.treePosition.id === focusedId && viz.treePosition.top > 0) return;
    nav.querySelector(`a[data-id="${focusedId}"]`)?.scrollIntoView({ block: "nearest" });
  });
</script>

{#snippet row(n: ConceptNode)}
  <a
    href="#{encodeHash({ kind: 'concept', id: n.id })}"
    data-id={n.id}
    class={{ selected: n.id === focusedId }}
    aria-current={n.id === focusedId ? "true" : undefined}
    onclick={(e) => {
      e.preventDefault();
      viz.openTreeRow(n.id);
    }}><span class="dot"></span>{n.title}</a
  >
{/snippet}

{#snippet branch(t: ConceptTree, parent?: ConceptTree, index = 0)}
  <div class="tnode" style="--dot:{viz.colorOf(t.node.type)}">
    {#if parent}
      {const next = $derived(parent.children[index + 1])}
      <!-- Each child owns the incoming segment and elbow. The next child's
           color starts at the fork and runs past any expanded descendants. -->
      <svg class="stem" aria-hidden="true">
        <!-- Paint the continuation first so the sibling elbow stays on top. -->
        {#if next}<line x1="2" y1="0" x2="2" y2="100%" stroke={viz.colorOf(next.node.type)} />{/if}
        {#if index === 0}<rect class="trunk" x="1.25" width="1.5" fill="var(--dot)" />{/if}
        <path d="M2 0 Q2 6 8 6 H10" stroke="var(--dot)" />
      </svg>
    {/if}
    {@render row(t.node)}
    {#if t.children.length}
      <div class="kids">
        {#each t.children as c, i (c.node.id)}{@render branch(c, t, i)}{/each}
      </div>
    {/if}
  </div>
{/snippet}

<nav id="list" bind:this={nav}>
  {#if viz.listing.tree}
    {@render branch(viz.listing.tree)}
    {#if viz.listing.rest.length}<div class="tree-divider"></div>{/if}
  {/if}
  {#each viz.listing.rest as n (n.id)}
    <div class="tnode" style="--dot:{viz.colorOf(n.type)}">{@render row(n)}</div>
  {/each}
  {#if viz.hiddenMatchCount > 0}
    <button class="hidden-note" onclick={() => viz.showAllTypes()}>
      +{viz.hiddenMatchCount}
      {viz.hiddenMatchCount === 1 ? "match" : "matches"} hidden by type filters — show all
    </button>
  {/if}
</nav>

<style>
  #list {
    border-top: 1px solid var(--grid);
    padding-top: 10px;
    /* Each elbow ends 6px below its origin, at the center of the label. */
    font-size: var(--text-md);
    line-height: calc(18 / 14);
    --row-pad: 7px;
    --row-middle: calc(0.5lh + var(--row-pad));
    --indent: 14px;
  }
  @media (max-width: 600px) {
    #list a {
      min-height: 44px;
    }
    #list {
      --row-pad: max(13px, 22px - 0.5lh);
    }
  }
  #list a {
    display: block;
    position: relative;
    padding: var(--row-pad) 4px var(--row-pad) 19px;
    border-radius: 5px;
    color: var(--ink-2);
    text-decoration: none;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  #list a:hover:not(.selected) {
    background: var(--row-hover);
    color: var(--ink-1);
  }
  #list a.selected {
    background: color-mix(in srgb, var(--dot) var(--selection-tint), var(--surface-1));
    color: var(--ink-1);
    font-weight: 600;
  }
  #list a.selected .dot {
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--dot) 70%, var(--ink-1));
  }
  .dot {
    position: absolute;
    top: calc(50% - 4px);
    left: 4px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--dot);
  }
  .tnode {
    position: relative;
  }
  .kids {
    position: relative;
    padding-left: var(--indent);
  }
  .stem {
    opacity: 0.5;
    position: absolute;
    top: calc(var(--row-middle) - 6px);
    left: calc(6px - var(--indent));
    width: 10px;
    height: 100%;
    overflow: visible;
    pointer-events: none;
    fill: none;
    stroke-width: 1.5px;
  }
  .trunk {
    /* One row back, less the 6px elbow and the parent dot's 4px radius. */
    --reach: calc(2 * var(--row-middle) - 10px);
    y: calc(-1 * var(--reach));
    height: var(--reach);
  }
  .tree-divider {
    border-top: 1px solid var(--grid);
    margin: 8px 2px 6px;
  }
  .hidden-note {
    display: block;
    width: 100%;
    padding: 4px;
    font: inherit;
    font-size: var(--text-xs);
    text-align: left;
    color: var(--ink-muted);
    background: none;
    border: none;
    border-radius: 5px;
    cursor: pointer;
  }
  .hidden-note:hover {
    background: var(--page);
    color: var(--ink-1);
  }
</style>
