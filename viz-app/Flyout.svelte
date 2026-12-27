<script lang="ts">
  import type { Snippet } from "svelte";
  const {
    title,
    anchor,
    compact = false,
    leading,
    onleading,
    action,
    onaction,
    onclose,
    children,
  }: {
    title: string;
    anchor?: HTMLElement;
    compact?: boolean;
    leading?: Snippet;
    onleading?: () => void;
    action?: string;
    onaction?: () => void;
    onclose?: () => void;
    children: Snippet;
  } = $props();
  let sheet: HTMLDialogElement;
  function position() {
    if (!anchor || !sheet.open) return;
    const rect = anchor.getBoundingClientRect();
    sheet.style.setProperty("--anchor-x", `${rect.right + 10}px`);
    sheet.style.setProperty("--anchor-y", `${rect.top}px`);
  }
  export function showModal() {
    sheet.showModal();
    position();
  }
  export function close() {
    sheet.close();
  }
  let startY: number | null = null;
  function start(e: PointerEvent) {
    if (window.innerWidth > 600 || (e.target as Element).closest("button")) return;
    startY = e.clientY;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }
  function end(e: PointerEvent) {
    if (startY !== null && e.clientY - startY > 48) sheet.close();
    startY = null;
  }
</script>

<svelte:window onresize={position} />
<dialog
  bind:this={sheet}
  class={{ compact }}
  aria-label={title}
  {onclose}
  onclick={(e) => {
    if (e.target !== sheet) return;
    const r = sheet.getBoundingClientRect();
    if (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right) close();
  }}
>
  <header role="group" onpointerdown={start} onpointerup={end} onpointercancel={() => (startY = null)}>
    {#if leading}<button class="leading" onclick={onleading}>{@render leading()}</button>{/if}
    <h2>{title}</h2>
    {#if action}<button class="action" onclick={onaction}>{action}</button>{/if}
  </header>
  {@render children()}
</dialog>

<style>
  dialog {
    position: fixed;
    inset: auto 0 0;
    margin: 0;
    padding: 0;
    width: 100%;
    max-width: 100%;
    max-height: 85dvh;
    border: 0;
    border-radius: 22px 22px 0 0;
    background: var(--surface-1);
    color: var(--ink-1);
    box-shadow: 0 -6px 40px #0002;
  }
  dialog[open] {
    display: flex;
    flex-direction: column;
  }
  dialog::backdrop {
    background: #0007;
  }
  header {
    position: relative;
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    padding: 14px 14px 4px;
    touch-action: none;
    border-bottom: 1px solid var(--grid);
  }
  header::before {
    content: "";
    position: absolute;
    top: 8px;
    left: 50%;
    transform: translateX(-50%);
    width: 36px;
    height: 4px;
    border-radius: 4px;
    background: var(--baseline);
  }
  header button {
    font: 500 var(--text-md) system-ui;
    min-height: 44px;
    min-width: 44px;
    border: 0;
    background: none;
    cursor: pointer;
    color: var(--link);
  }
  .leading {
    justify-self: start;
  }
  .action {
    justify-self: end;
  }
  h2 {
    grid-column: 2;
    font-size: var(--text-lg);
    margin: 0;
  }
  @media (min-width: 601px) {
    dialog {
      --width: 420px;
      --top: clamp(12px, var(--anchor-y), 100dvh - 560px);
      top: var(--top);
      left: min(var(--anchor-x), 100vw - var(--width) - 12px);
      bottom: auto;
      width: var(--width);
      max-height: calc(100dvh - var(--top) - 12px);
      border: 1px solid var(--baseline);
      border-radius: 14px;
      box-shadow:
        0 12px 40px #0003,
        0 2px 8px #0002;
    }
    header {
      display: none;
    }
    dialog.compact {
      --width: 320px;
      --top: clamp(12px, var(--anchor-y), 100dvh - 260px);
    }
    dialog::backdrop {
      background: #0002;
    }
  }
</style>
