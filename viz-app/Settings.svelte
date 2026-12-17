<script lang="ts">
  import Flyout from "./Flyout.svelte";
  import AboutModal from "./AboutModal.svelte";
  import type { VizState } from "./state.svelte";
  const { viz }: { viz: VizState } = $props();
  const choices = [
    {
      name: "System",
      value: null,
      icon: "M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM12 17v4m-4 0h8",
    },
    {
      name: "Light",
      value: 0,
      icon: "M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5",
    },
    { name: "Dark", value: 1, icon: "M21 14A9 9 0 0 1 10 3a9.1 9.1 0 1 0 11 11Z" },
  ];
  let sheet: Flyout;
  let trigger = $state<HTMLButtonElement>();
  let about = $state(false);
  let aboutButton: HTMLButtonElement;
</script>

<button
  bind:this={trigger}
  title="Settings"
  id="settings"
  aria-label="Settings"
  aria-haspopup="dialog"
  onclick={() => sheet.showModal()}
>
  <svg
    viewBox="0 0 24 24"
    width="22"
    height="22"
    fill="none"
    stroke="currentColor"
    stroke-width="1.7"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path
      d="M10 2h4l.5 2.4 1.1.5 2.1-1.3 2.7 2.7-1.3 2.1.5 1.1L22 10v4l-2.4.5-.5 1.1 1.3 2.1-2.7 2.7-2.1-1.3-1.1.5L14 22h-4l-.5-2.4-1.1-.5-2.1 1.3-2.7-2.7 1.3-2.1-.5-1.1L2 14v-4l2.4-.5.5-1.1-1.3-2.1 2.7-2.7 2.1 1.3 1.1-.5Z"
    />
    <circle cx="12" cy="12" r="3.5" />
  </svg>
</button>
<Flyout
  bind:this={sheet}
  title="Settings"
  anchor={trigger}
  compact
  action={viz.phone ? "Done" : undefined}
  onaction={() => sheet.close()}
  onclose={() => (about = false)}
>
  <div class="preferences">
    {#if viz.phone}<h3>Appearance</h3>{/if}
    <div class="appearance" role="group" aria-label="Appearance">
      {#each choices as choice}
        <button aria-pressed={viz.themeChoice === choice.value} onclick={() => viz.setTheme(choice.value)}
          ><svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="1.8"
            aria-hidden="true"><path d={choice.icon} /></svg
          >{choice.name}</button
        >
      {/each}
    </div>
    <button bind:this={aboutButton} class="about" onclick={() => (about = true)}>
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v5m0-9v.2" /></svg
      >About OKFlight
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        stroke-width="1.7"
        aria-hidden="true"><path d="M6 3l5 5-5 5" /></svg
      ></button
    >
  </div>
  {#if about}<AboutModal
      {viz}
      onClose={() => {
        about = false;
        aboutButton.focus({ preventScroll: true });
      }}
    />{/if}
</Flyout>

<style>
  button {
    font: 500 var(--text-md) system-ui;
    min-height: 44px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: none;
    color: var(--ink-1);
    border: 0;
    cursor: pointer;
  }
  #settings {
    height: 44px;
    color: var(--ink-2);
  }
  .preferences {
    padding: 18px 16px calc(16px + env(safe-area-inset-bottom, 0px));
    overflow: auto;
  }
  h3 {
    font-size: var(--text-base);
    margin: 0 0 10px;
  }
  .appearance {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    padding: 3px;
    gap: 2px;
    border: 1px solid var(--grid);
    background: var(--page);
    border-radius: 12px;
  }
  .appearance button {
    flex-direction: column;
    gap: 5px;
    padding: 10px 4px;
    border-radius: 10px;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .appearance button[aria-pressed="true"] {
    background: var(--surface-1);
    color: var(--link);
    box-shadow: 0 1px 4px #0002;
  }
  .about {
    margin-top: 20px;
    padding: 12px 0 0;
    border-top: 1px solid var(--grid);
    width: 100%;
    gap: 10px;
  }
  .about svg:last-child {
    margin-left: auto;
    color: var(--ink-muted);
  }
  @media (min-width: 601px) {
    #settings {
      min-height: 36px;
      height: 36px;
      border-radius: 8px;
    }
    #settings svg {
      width: 19px;
      height: 19px;
    }
    #settings:hover,
    #settings:focus-visible {
      background: var(--page);
      color: var(--link);
    }
    .preferences {
      padding: 14px 16px 12px;
    }
    .appearance button {
      padding: 8px 4px;
      font-size: var(--text-sm);
    }
    .appearance button:hover,
    .about:hover {
      color: var(--link);
    }
    .about {
      margin-top: 16px;
      padding-top: 10px;
      min-height: 36px;
    }
  }
</style>
