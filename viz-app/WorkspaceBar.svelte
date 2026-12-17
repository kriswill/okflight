<script lang="ts">
  import { onMount, tick } from "svelte";
  import type { VizState } from "./state.svelte";
  import ViewToggle from "./ViewToggle.svelte";
  const { viz }: { viz: VizState } = $props();
  const icons = {
    left: "M3 4h18v16H3z M9 4v16",
    right: "M3 4h18v16H3z M15 4v16",
    expand: "M4 10V4h6 M14 4h6v6 M20 14v6h-6 M10 20H4v-6",
    restore: "M10 4v6H4 M20 10h-6V4 M14 20v-6h6 M4 14h6v6",
    horizontal: "M3 12h18m-7-7 7 7-7 7",
    vertical: "M12 3v18m-7-7 7 7 7-7",
    two: "M2 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0m4 0h4m0 0a2 2 0 1 0 4 0 2 2 0 1 0-4 0m4 0h4m0 0a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
    one: "M3 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0m6 0h6m0 0a3 3 0 1 0 6 0 3 3 0 1 0-6 0",
    auto: "M5 8V4h4m6 0h4v4m0 8v4h-4m-6 0H5v-4m4-1 3-7 3 7m-5-2h4",
    labels: "M3 5h18v14H3z M7 10h10M7 14h6",
    compact: "M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h6v6h-6z",
    search: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0 M15 15l6 6",
  };
  function resize() {
    viz.resize(window.innerWidth, window.innerHeight);
  }
  onMount(resize);
  async function search() {
    viz.showExplorer(true);
    await tick();
    document.querySelector<HTMLInputElement>("#q")?.select();
  }
  function key(e: KeyboardEvent) {
    if (e.defaultPrevented || e.isComposing || document.querySelector('[role="dialog"][open],.overlay')) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      void search();
      return;
    }
    if (e.altKey || e.metaKey || e.ctrlKey) return;
    if (e.target instanceof HTMLElement && e.target.matches("input,textarea,select,[contenteditable=true]")) return;
    if (e.key === "/") {
      e.preventDefault();
      void search();
    }
    if (e.key === "Escape") {
      if (document.querySelector("#viewtoggle details[open]")) return;
      if (viz.maximized) viz.maximize();
      else if (viz.narrow && viz.panelOpen) viz.showReader(false);
      else if (viz.narrow && viz.sideOpen) viz.showExplorer(false);
    }
    if (e.key === "f" && !e.repeat) viz.maximize();
  }
</script>

<svelte:window onresize={resize} onkeydown={key} />
{#snippet icon(name: keyof typeof icons)}<svg
    viewBox="0 0 24 24"
    width="18"
    height="18"
    fill="none"
    stroke="currentColor"
    stroke-width="1.7"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"><path d={icons[name]} /></svg
  >{/snippet}
{#snippet option(name: keyof typeof icons, label: string, pressed: boolean, choose: () => void, disabled = false)}
  <button title={label} aria-label={label} aria-pressed={pressed} onclick={choose} {disabled}
    >{@render icon(name)}</button
  >
{/snippet}
{#if viz.maximized}
  <div class="full-tools">
    <h1 title={viz.model.displayName}>{viz.model.displayName}</h1>
    <button id="restore" title="Restore panels (Esc)" aria-label="Restore panels" onclick={() => viz.maximize()}
      >{@render icon("restore")}<span>Restore</span></button
    >
  </div>
  {#if viz.viewMode === "cards"}
    <div class="layout-icons">
      <div role="group" aria-label="Direction">
        {@render option("horizontal", "Left to right", viz.cardFlow === "h", () => viz.setCardFlow("h"))}
        {@render option("vertical", "Top to bottom", viz.cardFlow === "v", () => viz.setCardFlow("v"))}
      </div>
      <div role="group" aria-label="Connections">
        {@render option("two", "2-hop connections", viz.cardsDepth === 2, () => viz.setIsolate(2))}
        {@render option("one", "1-hop connections", viz.cardsDepth === 1, () => viz.setIsolate(1))}
      </div>
      <div role="group" aria-label="Second hop">
        {#each ["auto", "labels", "compact"] as const as mode}
          {@render option(
            mode,
            `Second hop: ${mode}`,
            viz.secondHop === mode,
            () => viz.setSecondHop(mode),
            viz.cardsDepth === 1,
          )}
        {/each}
      </div>
    </div>
  {/if}
{:else}
  <header id="workspace">
    <div class="tools">
      <button
        id="explorer"
        title={viz.sideOpen ? "Hide explorer" : "Show explorer"}
        aria-label="Explorer"
        aria-expanded={viz.sideOpen}
        onclick={() => viz.showExplorer(!viz.sideOpen)}>{@render icon("left")}<span>Explore</span></button
      >
      <button id="find" aria-label="Search bundle" title="Search bundle (/)" onclick={search}
        >{@render icon("search")}</button
      >
    </div>
    <ViewToggle {viz} />
    <div class="tools end">
      <button
        id="reader"
        disabled={!viz.canRead}
        title={viz.panelOpen ? "Hide document" : viz.canRead ? "Show document" : "Select a concept to read it"}
        aria-expanded={viz.panelOpen}
        aria-label="Document"
        onclick={() => viz.showReader(!viz.panelOpen)}>{@render icon("right")}<span>Read</span></button
      >
      <button id="maximize" title="Maximize view (F)" aria-label="Maximize view" onclick={() => viz.maximize()}
        >{@render icon("expand")}</button
      >
    </div>
  </header>
{/if}

<style>
  #workspace {
    position: absolute;
    inset: 0 0 auto;
    z-index: 5;
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    height: 52px;
    padding: 0 12px;
    background: var(--surface-1);
    border-bottom: 1px solid var(--grid);
  }
  .tools,
  button {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .end {
    justify-content: end;
  }
  button {
    background: none;
    border: 1px solid transparent;
    color: var(--ink-2);
    padding: 0 8px;
    height: 32px;
    font: 500 var(--text-sm) system-ui;
    border-radius: 7px;
    cursor: pointer;
  }
  button[aria-expanded="true"] {
    color: var(--ink-1);
    background: var(--page);
    border-color: var(--grid);
  }
  button:hover:not(:disabled) {
    color: var(--ink-1);
    background: var(--grid);
  }
  button:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .full-tools {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    pointer-events: none;
    position: absolute;
    left: 14px;
    top: 14px;
    right: 14px;
    z-index: 6;
  }
  .full-tools h1 {
    margin: 0;
    font: 600 var(--text-title) system-ui;
    color: var(--ink-1);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  #restore {
    flex: none;
    pointer-events: auto;
  }
  #restore {
    background: var(--surface-1);
    border-color: var(--baseline);
    box-shadow: 0 2px 12px #0002;
  }
  .layout-icons,
  .layout-icons [role="group"] {
    display: flex;
    align-items: center;
  }
  .layout-icons {
    background: var(--shelf);
    position: absolute;
    z-index: 6;
    bottom: 0;
    left: 50%;
    transform: translateX(-50%);
    padding: 6px 12px calc(6px + env(safe-area-inset-bottom, 0px));
    border: 1px solid var(--baseline);
    border-bottom: 0;
    border-radius: 16px 16px 0 0;
    box-shadow: 0 -2px 12px #0002;
  }
  /* Reverse the curve where the shelf meets the bottom edge. */
  .layout-icons::before,
  .layout-icons::after {
    content: "";
    position: absolute;
    bottom: 0;
    width: 12px;
    height: 12px;
    pointer-events: none;
    background: radial-gradient(circle at top left, transparent 11px, var(--baseline) 11px 12px, var(--shelf) 12px);
  }
  .layout-icons::before {
    right: 100%;
  }
  .layout-icons::after {
    left: 100%;
    transform: scaleX(-1);
  }
  .layout-icons [role="group"] + [role="group"] {
    border-left: 1px solid var(--baseline);
    margin-left: 4px;
    padding-left: 4px;
  }
  .layout-icons button {
    width: 32px;
    justify-content: center;
    padding: 0;
  }
  .layout-icons button[aria-pressed="true"]:enabled {
    background: var(--page);
    color: var(--link);
    border-color: var(--grid);
  }
  @media (max-width: 420px) {
    .full-tools {
      top: 6px;
      right: 6px;
      left: 6px;
    }
    #restore span {
      display: none;
    }
  }
  @media (max-width: 740px) {
    .tools span {
      display: none;
    }
    .tools {
      gap: 1px;
    }
    #workspace {
      padding: 0 6px;
    }
    button {
      padding: 0 6px;
    }
  }
  @media (max-width: 455px) {
    #find {
      display: none;
    }
    .tools button {
      padding: 0 5px;
    }
  }
</style>
