<script lang="ts">
  import type { VizState } from "./state.svelte";

  interface Props {
    viz: VizState;
    stageEl: HTMLElement | null;
    /** Bumped by Stage on window resize — clientWidth reads are not reactive. */
    resizeSeq?: number;
    inline?: boolean;
  }
  const { viz, stageEl, resizeSeq = 0, inline = false }: Props = $props();

  const isDark = $derived(viz.themeIndex === 1);
  const label = $derived(isDark ? "Switch to light theme" : "Switch to dark theme");
  // Stay clear of the detail panel — hug the graph's visible right edge
  // rather than the stage's, which the panel covers once it's open.
  const rightPx = $derived.by(() => {
    void resizeSeq;
    if (!stageEl || (viz.sel.kind === "none" && !viz.cardsIndexDoc)) return 16;
    return viz.panelPx(stageEl.clientWidth) + 16;
  });
</script>

<button
  id="theme-toggle"
  class="theme-toggle"
  type="button"
  aria-label={label}
  title={label}
  class:inline
  style:right={inline ? undefined : rightPx + "px"}
  onclick={() => viz.setTheme(isDark ? 0 : 1)}>{isDark ? "☀" : "☾"}</button
>

<style>
  .theme-toggle {
    position: absolute;
    bottom: 16px;
    z-index: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 36px;
    height: 36px;
    border: 1px solid var(--grid);
    border-radius: 50%;
    background: var(--surface-1);
    color: var(--ink-2);
    font-size: 16px;
    line-height: 1;
    cursor: pointer;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
  }
  .theme-toggle.inline {
    position: static;
    flex: none;
    width: 28px;
    height: 28px;
    box-shadow: none;
  }
  .theme-toggle:hover,
  .theme-toggle:focus-visible {
    color: var(--ink-1);
    border-color: var(--ink-muted);
    outline: none;
  }
</style>
