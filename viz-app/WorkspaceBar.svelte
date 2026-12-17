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
{#if viz.maximized}
  <button id="restore" title="Restore panels (Esc)" aria-label="Restore panels" onclick={() => viz.maximize()}
    >{@render icon("restore")} Restore</button
  >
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
  #restore {
    position: absolute;
    top: 14px;
    right: 14px;
    z-index: 6;
    background: var(--surface-1);
    border-color: var(--baseline);
    box-shadow: 0 2px 12px #0002;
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
