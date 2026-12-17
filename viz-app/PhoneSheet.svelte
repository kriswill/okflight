<script lang="ts">
  import type { Snippet } from "svelte";
  const {
    title,
    cancel = false,
    action,
    onaction,
    onclose,
    children,
  }: {
    title: string;
    cancel?: boolean;
    action: string;
    onaction: () => void;
    onclose?: () => void;
    children: Snippet;
  } = $props();
  let sheet: HTMLDialogElement;
  export function showModal() {
    sheet.showModal();
  }
  export function close() {
    sheet.close();
  }
  let startY: number | null = null;
  function start(e: PointerEvent) {
    if ((e.target as Element).closest("button")) return;
    startY = e.clientY;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }
  function end(e: PointerEvent) {
    if (startY !== null && e.clientY - startY > 48) sheet.close();
    startY = null;
  }
</script>

<dialog
  bind:this={sheet}
  aria-label={title}
  {onclose}
  onclick={(e) => {
    if (e.target === sheet && e.clientY < sheet.getBoundingClientRect().top) close();
  }}
>
  <header role="group" onpointerdown={start} onpointerup={end} onpointercancel={() => (startY = null)}>
    {#if cancel}<button class="cancel" onclick={close}>Cancel</button>{/if}
    <h2>{title}</h2>
    <button class="action" onclick={onaction}>{action}</button>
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
  .cancel {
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
</style>
