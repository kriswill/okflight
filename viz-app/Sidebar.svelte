<script lang="ts">
  import ConceptList from "./ConceptList.svelte";
  import Settings from "./Settings.svelte";
  import Filters from "./Filters.svelte";
  import Results from "./Results.svelte";
  import type { VizState } from "./state.svelte";
  const { viz }: { viz: VizState } = $props();
  let scroller = $state<HTMLElement>();
  $effect(() => {
    // Back can move between two positions in an already mounted list.
    void viz.navigationSeq;
    const query = viz.query.trim();
    const saved = viz.searchPosition;
    if (saved.query !== query) {
      saved.query = query;
      saved.top = 0;
      saved.focusKey = "";
    }
    if (!scroller) return;
    if (!query) {
      const tree = viz.treePosition;
      const id = viz.treeId;
      if (tree.id !== id) {
        tree.id = id;
        tree.top = 0;
      }
      scroller.scrollTop = tree.top;
      return;
    }
    scroller.scrollTop = saved.top;
    if (saved.focusKey) {
      const target =
        saved.focusKey === "search"
          ? null
          : [...scroller.querySelectorAll<HTMLButtonElement>("button[data-hit]")].find(
              (el) => el.dataset.hit === saved.focusKey,
            );
      saved.focusKey = "";
      (target ?? document.getElementById("q"))?.focus({ preventScroll: true });
      // The saved offset may no longer reveal the hit after a viewport change.
      if (target) {
        const row = target.getBoundingClientRect();
        const viewport = scroller.getBoundingClientRect();
        if (viewport.height && (row.bottom <= viewport.top || row.top >= viewport.bottom)) {
          target.scrollIntoView({ block: "nearest" });
        }
      }
    }
  });
</script>

<aside id="side" aria-label="Explore">
  <div class="top">
    <div class="heading"
      ><div>
        <h1 title={viz.model.displayName}>{viz.model.displayName}</h1>
        <div id="counts"
          >{viz.model.nodes.length} concepts <span>·</span> {viz.model.edges.length.toLocaleString()} links</div
        >
      </div><Settings {viz} /></div
    >
    <Filters {viz} />
  </div>
  <div
    class="scroll"
    bind:this={scroller}
    onscroll={(e) => {
      // A queued scroll can fire after the reader has unmounted this list.
      if (!e.currentTarget.isConnected) return;
      const position = viz.searchPosition.query ? viz.searchPosition : viz.treePosition;
      position.top = e.currentTarget.scrollTop;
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
  .heading {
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
  @media (min-width: 601px) {
    .heading {
      grid-template-columns: minmax(0, 1fr) 36px;
      gap: 6px;
    }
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
