<script lang="ts">
  import type { VizState } from "./state.svelte";
  import IsolateControl from "./IsolateControl.svelte";
  const { viz }: { viz: VizState } = $props();
  let menu: HTMLDetailsElement | undefined = $state();
  function outside(e: Event) {
    if (menu && !menu.contains(e.target as Node)) menu.open = false;
  }
</script>

<svelte:window
  onpointerdown={outside}
  onfocusin={outside}
  onkeydown={(e) => {
    if (menu?.open && e.key === "Escape") {
      menu.open = false;
      menu.querySelector("summary")?.focus();
      e.preventDefault();
    }
  }}
/>
<div id="viewtoggle">
  <div class="row modes" role="group" aria-label="View">
    <button
      class="seg"
      class:active={viz.viewMode === "cards"}
      aria-pressed={viz.viewMode === "cards"}
      onclick={() => viz.setViewMode("cards")}
      ><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2 5h6v10H2z M12 3h6v5h-6z M12 12h6v5h-6z" /></svg
      >cards</button
    >
    <button
      class="seg"
      class:active={viz.viewMode === "graph"}
      aria-label="3D graph"
      aria-pressed={viz.viewMode === "graph"}
      onclick={() => viz.setViewMode("graph")}
      ><svg viewBox="0 0 20 20" aria-hidden="true"
        ><circle cx="5" cy="6" r="2.5" /><circle cx="15" cy="4" r="2.5" /><circle cx="12" cy="15" r="2.5" /><path
          d="M7.5 5.5l5-1M6.5 8l4 5m2-1L14 7"
        /></svg
      >3D</button
    >
  </div>
  {#if viz.viewMode === "cards" || viz.selectedConcept}
    <details bind:this={menu}>
      <summary aria-label="Layout settings" title="Layout settings"
        ><svg viewBox="0 0 20 20" aria-hidden="true"
          ><path d="M2 6h4m4 0h8M2 14h9m4 0h3" /><circle cx="8" cy="6" r="2" /><circle cx="13" cy="14" r="2" /></svg
        ><span>Layout</span></summary
      >
      <div class="options">
        {#if viz.viewMode === "cards"}
          <div class="row" id="flow"
            ><span>Direction</span>
            <button
              class="seg"
              aria-label="Left to right"
              aria-pressed={viz.cardFlow === "h"}
              class:active={viz.cardFlow === "h"}
              onclick={() => viz.setCardFlow("h")}>→</button
            >
            <button
              class="seg"
              aria-label="Top to bottom"
              aria-pressed={viz.cardFlow === "v"}
              class:active={viz.cardFlow === "v"}
              onclick={() => viz.setCardFlow("v")}>↓</button
            >
          </div>
          <div class="row" id="hops"
            ><span>Connections</span>{#each [2, 1] as const as n}<button
                class="seg"
                class:active={viz.cardsDepth === n}
                aria-pressed={viz.cardsDepth === n}
                onclick={() => viz.setIsolate(n)}>{n}-hop</button
              >{/each}</div
          >
          {#if viz.cardsDepth === 2}
            <div class="row" id="second-hop" role="group" aria-label="Second hop">
              <span>Second hop</span>
              {#each ["auto", "labels", "compact"] as const as mode}
                <button
                  class="seg"
                  class:active={viz.secondHop === mode}
                  aria-pressed={viz.secondHop === mode}
                  onclick={() => viz.setSecondHop(mode)}>{mode}</button
                >
              {/each}
            </div>
          {/if}
        {:else}<IsolateControl {viz} />{/if}
      </div>
    </details>
  {/if}
</div>

<style>
  #viewtoggle,
  .row,
  button,
  summary {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  #viewtoggle {
    font-size: var(--text-sm);
    color: var(--ink-2);
    gap: 12px;
  }
  svg {
    width: 17px;
    height: 17px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linejoin: round;
    stroke-linecap: round;
  }
  .modes {
    background: var(--page);
    padding: 3px;
    border-radius: 10px;
    border: 1px solid var(--grid);
    gap: 2px;
  }
  button.seg,
  summary {
    min-height: 28px;
    padding: 0 11px;
    font-weight: 500;
    border-radius: 7px;
    cursor: pointer;
    text-transform: capitalize;
    white-space: nowrap;
  }
  button.seg.active {
    border-color: var(--grid);
    background: var(--surface-1);
    color: var(--ink-1);
    box-shadow: 0 1px 3px #0002;
  }
  button.seg.active svg {
    color: var(--link);
  }
  summary {
    padding: 0 6px;
  }
  summary:hover,
  button.seg:hover {
    background: var(--grid);
  }
  summary::-webkit-details-marker {
    display: none;
  }
  .options {
    position: absolute;
    top: 46px;
    left: 50%;
    transform: translateX(-50%);
    width: min(21rem, 95vw);
    padding: 15px;
    display: grid;
    gap: 12px;
    background: var(--surface-1);
    border: 1px solid var(--baseline);
    box-shadow: 0 8px 28px #0003;
    border-radius: 12px;
  }
  .row span {
    margin-right: auto;
  }
  #flow button {
    font-size: var(--text-lg);
  }
  .options .row {
    flex-wrap: wrap;
    gap: 2px;
  }
  .options .seg.active {
    background: var(--page);
    color: var(--link);
  }
  #second-hop span {
    min-width: 6em;
  }
  #second-hop button {
    padding-inline: 0.55em;
  }
  #hops,
  #second-hop {
    padding-top: 10px;
    border-top: 1px solid var(--grid);
  }
  @media (max-width: 580px) {
    summary span {
      display: none;
    }
    #viewtoggle {
      gap: 4px;
    }
    button.seg {
      padding: 0 7px;
    }
  }
  @media (max-width: 380px) {
    .modes svg {
      display: none;
    }
  }
</style>
