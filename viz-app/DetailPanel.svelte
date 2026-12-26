<script lang="ts">
  import { tick } from "svelte";
  import { formatDate } from "./dates";
  import { familyRows } from "./families";
  import { encodeHash } from "./hash";
  import { createMd, esc } from "./markdown";
  import { isPlainObject, list } from "./okf-fields";
  import type { ConceptNode } from "./data";
  import type { VizState } from "./state.svelte";

  interface Props {
    viz: VizState;
    stageEl: HTMLElement | null;
    /** Bumped by Stage on window resize — clientWidth reads are not reactive. */
    resizeSeq?: number;
  }
  const { viz, stageEl, resizeSeq = 0 }: Props = $props();

  // svelte-ignore state_referenced_locally -- viz's identity never changes
  const md = createMd({
    files: viz.model.files,
    byId: viz.model.byId,
    dirs: viz.model.dirs,
    commitUrl: viz.model.commitUrl,
    commits: viz.model.commits,
    bundleDir: viz.model.cfg.bundle.dir,
    bundles: viz.model.bundles,
    root: viz.model.root,
    math: viz.model.cfg.display.math,
  });

  const file = $derived(viz.sel.kind === "file" ? viz.model.files[viz.sel.path] : null);
  const filePath = $derived(viz.sel.kind === "file" ? viz.sel.path : "");
  const dir = $derived(viz.sel.kind === "dir" ? viz.model.dirs[viz.sel.path] : null);
  const dirPath = $derived(viz.sel.kind === "dir" ? viz.sel.path : "");
  // Cards view, nothing selected: the focused index doc (bundle or root).
  const indexDoc = $derived(viz.cardsIndexDoc);
  const indexTitle = $derived(
    indexDoc ? indexDoc.title || (viz.cardsBundle ? viz.cardsBundle + "/" : viz.model.displayName) : "",
  );
  /** Pseudo doc id whose directory the index body's links resolve against. */
  const indexFromId = $derived(viz.cardsBundle ? viz.cardsBundle + "/index" : "index");

  const fmtDate = (v: unknown) => formatDate(v, viz.model.cfg.display.dateFormat);

  const fmRows = (n: ConceptNode) => {
    const pathLink = (value: string) => md.pathLink(n.id, value);
    const plain = (k: string, v: unknown): string => {
      if (k === "resource" && typeof v === "string") return pathLink(v) ?? esc(v);
      const date = fmtDate(v);
      if (date) return esc(date);
      const val = esc(Array.isArray(v) ? v.join(", ") : v);
      return k === "description" ? md.autolinkPaths(val) : val;
    };
    const skip = ["title", "type"];
    const normalize = (text: string) => text.trim().replace(/\s+/g, " ");
    const opening = n.body.trim().split(/\r?\n[ \t]*\r?\n/, 1)[0] ?? "";
    if (typeof n.fm.description === "string" && normalize(n.fm.description) === normalize(opening))
      skip.push("description");
    return familyRows({ fmtDate, pathLink, plain }, n.fm, skip);
  };

  const sourcesOf = (fm: Record<string, unknown>) => (list(fm, "sources") ?? []).filter(isPlainObject);

  const NONE = '<span style="color:var(--ink-muted)">none</span>';
  const linkList = (ids: string[]) =>
    ids.map((i) => `<a href="#" data-node="${esc(i)}">${esc(viz.model.byId[i]!.title)}</a>`).join(" · ") || NONE;

  const outLinks = (id: string) => viz.model.edges.filter((e) => e.s === id).map((e) => e.t);
  const refList = (refs: string[]) => linkList(refs.filter((i) => viz.model.byId[i]));

  // Markdown bodies and embedded source emit plain anchors — one delegate
  // handles them (same contract as the legacy innerHTML panel).
  function onClick(e: MouseEvent) {
    const t = e.target as Element;
    if (t.closest(".close")) {
      if (viz.phone) return viz.returnFromReader();
      // Closing a panel is a dismissal, not a navigation — the cards focus
      // must not change under the user: the index panel hides in place, and
      // a file/dir panel over a bundle focus falls back to that bundle.
      if (viz.sel.kind === "none") viz.hideIndexPanel();
      else if (viz.cardsBundle) viz.dismissSelection();
      else viz.clearSelection();
      return;
    }
    const af = t.closest("a[data-file]") as HTMLElement | null;
    if (af) {
      e.preventDefault();
      viz.selectFile(af.dataset.file!);
      return;
    }
    const ad = t.closest("a[data-dir]") as HTMLElement | null;
    if (ad) {
      e.preventDefault();
      viz.selectDir(ad.dataset.dir!);
      return;
    }
    const ab = t.closest("a[data-bundle]") as HTMLElement | null;
    if (ab) {
      e.preventDefault();
      const path = ab.dataset.bundle ?? "";
      if (path) viz.focusBundle(path);
      else {
        // The root index link: the root card lives in the cards view.
        viz.setViewMode("cards");
        viz.clearSelection();
      }
      return;
    }
    const a = t.closest("a[data-node]") as HTMLElement | null;
    if (a) {
      e.preventDefault();
      viz.selectConcept(a.dataset.node!, true);
      return;
    }
    // Footnote marks scroll to their definition (and back) inside the panel —
    // never a real hash navigation, which would clobber the view state.
    const fn = t.closest("a[data-fn]") as HTMLElement | null;
    if (fn) {
      e.preventDefault();
      const target = panelEl?.querySelector(`[data-fn-target="${CSS.escape(fn.dataset.fn!)}"]`);
      target?.scrollIntoView({ block: "nearest" });
    }
  }

  let panelEl: HTMLElement | null = $state(null);
  let resizing = $state(false);
  function onPointerDown(e: PointerEvent) {
    if (!(e.target as Element).closest(".resizer")) return;
    e.preventDefault();
    resizing = true;
    panelEl?.setPointerCapture(e.pointerId);
  }
  function onPointerMove(e: PointerEvent) {
    if (!resizing || !stageEl) return;
    const rect = stageEl.getBoundingClientRect();
    viz.setPanelW(Math.round(Math.min(Math.max(300, rect.right - e.clientX), rect.width * 0.92)));
  }
  function onPointerUp() {
    if (!resizing) return;
    resizing = false;
    viz.persistPanelW();
  }

  const widthStyle = $derived.by(() => {
    void resizeSeq;
    return stageEl ? viz.panelPx(stageEl.clientWidth) + "px" : undefined;
  });

  // Keep positions per browser visit, not per document. A new click starts at
  // the top, while Back/Forward can restore even repeated visits to one link.
  const readingPositions = new WeakMap<NavigationHistoryEntry, number>();
  // In-place query/filter edits replace the entry object, not its history slot.
  $effect(() => {
    const navigation = window.navigation;
    if (!navigation) return;
    function transfer(event: NavigationCurrentEntryChangeEvent) {
      const entry = navigation.currentEntry;
      const top = readingPositions.get(event.from);
      if (entry && event.navigationType === "replace" && top !== undefined) readingPositions.set(entry, top);
    }
    navigation.addEventListener("currententrychange", transfer);
    return () => navigation.removeEventListener("currententrychange", transfer);
  });
  function rememberPosition(event: Event) {
    const panel = event.currentTarget as HTMLElement;
    const entry = window.navigation?.currentEntry;
    if (entry && panel.isConnected && panel.clientHeight) readingPositions.set(entry, panel.scrollTop);
  }

  $effect(() => {
    void viz.sel;
    void viz.cardsBundle;
    const panel = panelEl;
    if (!panel) return;
    // App writes the selection hash in the same update as the reader render.
    void tick().then(() => {
      const entry = window.navigation?.currentEntry;
      if (panel.isConnected) panel.scrollTop = (entry && readingPositions.get(entry)) ?? 0;
    });
  });
</script>

{#if viz.sel.kind !== "none" || indexDoc}
  <!-- Click/pointer handlers are delegates for keyboard-reachable anchors and
       the close button inside — the section itself is not the interactive
       element. -->
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <section
    id="panel"
    aria-live="polite"
    bind:this={panelEl}
    onscroll={rememberPosition}
    style:width={widthStyle}
    onclick={onClick}
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={onPointerUp}
  >
    <div class={["resizer", { active: resizing }]}></div>
    <!-- Locked header: back link (when a concept referred us here) or a title
         crumb, plus close — always visible while the body scrolls. -->
    <header class="bar">
      {#if (viz.sel.kind === "file" || viz.sel.kind === "dir") && viz.backConcept}
        <a href="#{encodeHash({ kind: 'concept', id: viz.backConcept.id })}" class="back" data-node={viz.backConcept.id}
          >← {viz.backConcept.title}</a
        >
      {:else if viz.selectedConcept}
        <span class="crumb title">{viz.selectedConcept.title}</span>
      {:else if indexDoc}
        <span class="crumb title">{indexTitle}</span>
      {:else if viz.sel.kind === "dir"}
        <span class="crumb">{dirPath.split("/").pop()}/</span>
      {:else}
        <span class="crumb">{filePath.split("/").pop()}</span>
      {/if}
      <button class="close" aria-label={viz.phone ? "Back" : "Close"}
        >{#if viz.phone}<svg
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.4"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"><path d="M20 12H4m7-7-7 7 7 7" /></svg
          >{:else}×{/if}</button
      >
    </header>
    {#if viz.selectedConcept}
      {const n = $derived(viz.selectedConcept)}
      {const rows = $derived(fmRows(n))}
      {const sources = $derived(sourcesOf(n.fm))}
      {#snippet typeLabel()}<span class="chip"
          ><span class="dot" style="background:{viz.colorOf(n.type)}"></span>{n.type}</span
        >{/snippet}
      {#if rows}
        {#key n.id}
          <details class="metadata" open={!n.body.trim()}>
            <summary>
              {@render typeLabel()}
              <span class="fields"
                >Details{#if sources.length}{" · "}{sources.length}
                  {sources.length === 1 ? "source" : "sources"}{/if}</span
              >
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"
                ><path d="M3 6l5 5 5-5" stroke="currentColor" stroke-width="1.6" fill="none" /></svg
              >
            </summary>
            <div class="fields-wrap"><table class="fm"><tbody>{@html rows}</tbody></table></div>
          </details>
        {/key}
      {:else}{@render typeLabel()}{/if}
      <div id="body-md">{@html md.mdToHtml(n.body, n.id, { sources })}</div>
      <div class="backlinks"><h4>Links to</h4>{@html linkList(outLinks(n.id))}</div>
      <div class="backlinks"><h4>Cited by</h4>{@html linkList(viz.model.inLinks[n.id] || [])}</div>
    {:else if file}
      {#if file.md != null}
        <!-- Markdown files read as documents: back link, rendered body,
             backlinks — no source view or metadata table. -->
        <div id="body-md" class="md-doc">{@html md.mdFileToHtml(file.md, filePath)}</div>
        <div class="backlinks"><h4>Referenced by</h4>{@html refList(file.refs)}</div>
      {:else}
        <h2>{filePath.split("/").pop()}</h2>
        <span class="chip"><span class="dot" style="background:var(--ink-muted)"></span>{file.lang}</span>
        <table class="fm">
          <tbody>
            <tr><td>path</td><td>{filePath}</td></tr>
            <tr><td>language</td><td>{file.lang}</td></tr>
            <tr><td>lines</td><td>{file.lines}</td></tr>
            <tr><td>size</td><td>{(file.size / 1024).toFixed(1)} KB</td></tr>
            <tr><td>last commit</td><td>{fmtDate(file.date) ?? file.date}</td></tr>
          </tbody>
        </table>
        <div class="backlinks flat"><h4>Referenced by</h4>{@html refList(file.refs)}</div>
        <pre class="src">{@html file.html}</pre>
      {/if}
    {:else if dir}
      <h2>{dirPath.split("/").pop()}/</h2>
      <span class="chip"><span class="dot" style="background:var(--ink-muted)"></span>directory</span>
      <table class="fm">
        <tbody>
          <tr><td>path</td><td>{dirPath}/</td></tr>
          <tr><td>entries</td><td>{dir.dirs.length + dir.files.length}</td></tr>
          <tr><td>last commit</td><td>{fmtDate(dir.date) ?? dir.date}</td></tr>
        </tbody>
      </table>
      <div class="backlinks flat"><h4>Referenced by</h4>{@html refList(dir.refs)}</div>
      <ul class="dir-list">
        {#each dir.dirs as d (d)}
          <li>
            {#if viz.model.dirs[d]}
              <a href="#{encodeHash({ kind: 'dir', path: d })}" data-dir={d}>{d.split("/").pop()}/</a>
            {:else}
              <span>{d.split("/").pop()}/</span>
            {/if}
          </li>
        {/each}
        {#each dir.files as f (f)}
          {const ef = $derived(viz.model.files[f])}
          <li>
            {#if ef}
              <a href="#{encodeHash({ kind: 'file', path: f })}" data-file={f}>{f.split("/").pop()}</a>
              <span class="meta">{ef.lines} lines · {(ef.size / 1024).toFixed(1)} KB</span>
            {:else}
              <span>{f.split("/").pop()}</span>
              <span class="meta">not embedded</span>
            {/if}
          </li>
        {/each}
      </ul>
    {:else if indexDoc}
      <!-- The focused index.md read as a document; its listing links navigate
           (concepts select, sub-bundle indexes refocus). -->
      <span class="chip"><span class="dot" style="background:var(--ink-muted)"></span>index</span>
      <div id="body-md" class="md-doc">{@html md.mdToHtml(indexDoc.body ?? "", indexFromId)}</div>
    {/if}
  </section>
{/if}

<style>
  #panel {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    width: min(460px, 85%);
    background: var(--surface-1);
    scroll-padding-top: 3.5rem;
    border-left: 1px solid var(--grid);
    --reader-gutter: 1.125rem;
    padding: 0 var(--reader-gutter) 1.125rem;
    overflow-y: auto;
    z-index: 2;
  }
  @media (max-width: 600px) {
    #panel {
      width: 100%;
      border-left: 0;
    }
    .resizer {
      display: none;
    }
  }
  @media (min-width: 1180px) {
    #panel {
      --reader-gutter: 1.5rem;
    }
  }
  .resizer {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    width: 6px;
    cursor: col-resize;
    touch-action: none;
    z-index: 4;
  }
  .resizer:hover,
  .resizer.active {
    background: var(--grid);
  }
  .bar {
    position: sticky;
    top: 0;
    z-index: 3;
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 0 calc(-1 * var(--reader-gutter)) 0.75rem;
    padding: 0.625rem var(--reader-gutter);
    background: var(--surface-1);
    border-bottom: 1px solid var(--grid);
  }
  .bar .back,
  .bar .crumb {
    font-size: var(--text-xs);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .bar .crumb {
    color: var(--ink-muted);
  }
  .bar .crumb.title {
    font-size: var(--text-title);
    font-weight: 600;
    color: var(--ink-1);
  }
  .bar .crumb,
  .bar .back {
    margin-right: auto;
  }
  .bar .close {
    --target: 32px;
    width: var(--target);
    height: var(--target);
    margin-block: calc((1em - var(--target)) / 2);
    margin-right: calc((0.62em - var(--target)) / 2);
    border-radius: 7px;
    display: grid;
    place-items: center;
    flex: none;
    cursor: pointer;
    color: var(--ink-muted);
    font-size: var(--text-xl);
    line-height: 1;
    border: 0;
    background: none;
    padding: 0;
  }
  .bar .close:hover,
  .bar .close:focus-visible {
    color: var(--ink-1);
    background: var(--grid);
  }
  @media (pointer: coarse), (max-width: 600px) {
    .bar .close {
      --target: 44px;
    }
  }
  #panel h2 {
    font-size: var(--text-lg);
    margin: 0 0 4px;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--text-xs);
    color: var(--ink-2);
    border: 1px solid var(--grid);
    border-radius: 999px;
    padding: 2px 9px;
    margin-bottom: 10px;
  }
  .dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    flex: none;
    box-shadow: 0 0 0 2px var(--surface-1);
  }
  .metadata {
    margin-bottom: 16px;
  }
  summary {
    display: flex;
    align-items: center;
    gap: 6px;
    cursor: pointer;
    color: var(--ink-2);
    font-size: var(--text-xs);
  }
  summary::-webkit-details-marker {
    display: none;
  }
  summary:hover,
  .metadata[open] summary {
    color: var(--link);
  }
  summary .chip {
    margin: 0 auto 0 0;
    overflow-wrap: anywhere;
    min-width: 0;
  }
  summary svg {
    flex: none;
  }
  .metadata[open] svg {
    transform: rotate(180deg);
  }
  .fields {
    text-align: right;
    flex-shrink: 0;
    max-width: 60%;
  }
  .fields-wrap {
    overflow-x: auto;
    margin-top: 12px;
  }
  table.fm {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--text-xs);
    line-height: 1.55;
    margin: 8px 0 14px;
  }
  .metadata table.fm {
    margin: 0;
    border-bottom: 1px solid var(--grid);
  }
  table.fm > tbody > :global(tr > td) {
    border-top: 1px solid var(--grid);
    padding: 7px 0;
    vertical-align: top;
    overflow-wrap: anywhere;
  }
  table.fm > tbody > :global(tr > td:first-child) {
    color: var(--ink-2);
    padding-right: 14px;
    width: 26%;
  }
  /* OKF v0.2 families (families.ts): nested tables, actor tags, tier/status
     chips, the stale badge. Global — the rows are @html strings. */
  table.fm :global(table.sub) {
    border-collapse: collapse;
    font-size: var(--text-note);
    margin: 0;
    width: 100%;
  }
  table.fm :global(table.sub td),
  table.fm :global(table.sub th) {
    border-top: 0;
    padding: 2px 8px 2px 0;
    vertical-align: top;
    text-align: left;
    white-space: normal;
    width: auto;
    color: inherit;
  }
  table.fm :global(table.sub th) {
    color: var(--ink-muted);
    font-weight: 500;
  }
  table.fm :global(table.sub td:first-child) {
    color: var(--ink-muted);
  }
  table.fm :global(table.sources td:first-child) {
    color: inherit;
  }
  table.fm :global(tr.win td) {
    color: var(--ink-muted);
    font-size: var(--text-caption);
  }
  table.fm :global(ul.events) {
    margin: 2px 0 0;
    padding-left: 0;
    list-style: none;
  }
  table.fm :global(ol.sub) {
    margin: 0;
    padding-left: 16px;
  }
  table.fm :global(.actor .kind) {
    color: var(--ink-muted);
    font-size: var(--text-micro);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    margin-right: 3px;
  }
  table.fm :global(.actor-human) {
    color: var(--link);
  }
  table.fm :global(.when),
  table.fm :global(.dim),
  table.fm :global(.range) {
    color: var(--ink-muted);
  }
  table.fm :global(.fam-chip) {
    display: inline-block;
    font-size: var(--text-fine);
    line-height: calc(16 / 10.5);
    padding: 0 7px;
    border-radius: 999px;
    border: 1px solid var(--grid);
    margin-right: 6px;
    vertical-align: middle;
  }
  table.fm :global(.tier-human-reviewed),
  table.fm :global(.status-stable) {
    border-color: color-mix(in srgb, var(--ok, #3fb950) 60%, transparent);
    color: var(--ok, #3fb950);
  }
  table.fm :global(.tier-machine-confirmed),
  table.fm :global(.status-draft) {
    border-color: color-mix(in srgb, var(--warn, #d29922) 60%, transparent);
    color: var(--warn, #d29922);
  }
  table.fm :global(.tier-unverified) {
    color: var(--ink-muted);
  }
  table.fm :global(.status-deprecated),
  table.fm :global(.stale) {
    border-color: color-mix(in srgb, var(--danger, #f85149) 60%, transparent);
    color: var(--danger, #f85149);
  }
  #body-md :global(sup.fn) {
    font-size: var(--text-micro);
    line-height: 0;
  }
  #body-md :global(.footnotes) {
    border-top: 1px solid var(--grid);
    margin-top: 12px;
    padding-top: 6px;
    font-size: var(--text-note);
    color: var(--ink-muted);
  }
  #body-md :global(.footnotes ol) {
    padding-left: 18px;
    margin: 0;
  }
  .backlinks {
    border-top: 1px solid var(--grid);
    margin-top: 14px;
    padding-top: 10px;
  }
  .backlinks.flat {
    border-top: 0;
    margin-top: 0;
    padding-top: 0;
  }
  .backlinks h4 {
    font-size: var(--text-xs);
    color: var(--ink-muted);
    margin-bottom: 4px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  /* Injected via {@html} — must escape Svelte's scoping. */
  #body-md {
    container-type: inline-size;
    line-height: 1.8;
    color: color-mix(in srgb, var(--ink-1) 48%, var(--ink-2));
    overflow-wrap: anywhere;
    max-width: 72ch;
    margin-inline: auto;
  }
  #body-md :global(strong) {
    color: var(--ink-1);
    font-weight: 600;
  }
  /* A rendered markdown document's leading heading acts as the panel title. */
  #body-md.md-doc :global(h3:first-child) {
    color: var(--ink-1);
    font-size: 1.25rem;
    margin: 0 0 8px;
  }
  #body-md :global(h3) {
    color: var(--ink-1);
    font-size: var(--text-xl);
    font-weight: 650;
    line-height: 1.35;
    margin: 1.45em 0 0.55em;
  }
  #body-md :global(p) {
    line-height: 1.95;
    margin: 0 0 1.2em;
  }
  #body-md :global(ul),
  #body-md :global(ol),
  #body-md :global(pre) {
    margin: 0 0 1em;
  }
  #body-md :global(ul),
  #body-md :global(ol) {
    padding-left: 20px;
  }
  #body-md :global(li) {
    margin-bottom: 0.5rem;
  }
  #body-md :global(li::marker) {
    color: var(--ink-muted);
  }
  #body-md :global(code) {
    font-family: ui-monospace, Menlo, monospace;
    font-size: 0.88em;
  }
  #body-md :global(:not(pre) > code) {
    font-size: 0.93em;
    color: color-mix(in srgb, var(--ink-1) 55%, #d89532);
    background: color-mix(in srgb, var(--ink-1) 12%, transparent);
    border-radius: 4px;
    padding: 0.1em 0.3em;
  }
  /* Cloning padding at every soft wrap can push long paths into the gutter. */
  @container (min-width: 24rem) {
    #body-md :global(:not(pre) > code) {
      -webkit-box-decoration-break: clone;
      box-decoration-break: clone;
    }
  }
  #body-md :global(pre) {
    background: var(--page);
    border: 1px solid var(--grid);
    border-radius: 6px;
    padding: 12px 14px;
    line-height: 1.48;
    overflow-x: auto;
  }
  #body-md :global(a > code) {
    color: inherit;
  }
  #body-md :global(.tbl-wrap) {
    overflow-x: auto;
    margin: 0 0 10px;
  }
  #body-md :global(.tbl-wrap table) {
    border-collapse: collapse;
    font-size: var(--text-compact);
    width: 100%;
  }
  #body-md :global(.tbl-wrap th),
  #body-md :global(.tbl-wrap td) {
    border: 1px solid var(--grid);
    padding: 4px 8px;
    text-align: left;
    vertical-align: top;
  }
  #body-md :global(.tbl-wrap th) {
    color: var(--ink-1);
    background: var(--page);
  }
  #body-md :global(a) {
    color: var(--link);
    text-underline-offset: 0.18em;
    text-decoration-color: color-mix(in srgb, var(--link) 50%, transparent);
  }
  #body-md :global(a:hover) {
    text-decoration-color: currentColor;
  }
  .dir-list {
    list-style: none;
    padding: 0;
    margin-top: 12px;
    font:
      var(--text-compact)/1.6 ui-monospace,
      Menlo,
      monospace;
  }
  .dir-list li {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
    padding: 3px 6px;
    border-top: 1px solid var(--grid);
  }
  .dir-list li:last-child {
    border-bottom: 1px solid var(--grid);
  }
  .dir-list .meta {
    color: var(--ink-muted);
    font-size: var(--text-caption);
    white-space: nowrap;
  }
  .src {
    background: var(--page);
    border: 1px solid var(--grid);
    border-radius: 6px;
    padding: 10px 12px;
    overflow-x: auto;
    white-space: pre;
    margin-top: 12px;
    font:
      var(--text-xs)/1.55 ui-monospace,
      Menlo,
      monospace;
    color: var(--ink-2);
  }
  .src :global(a) {
    color: inherit;
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .src :global(a:hover) {
    color: var(--link);
  }
  .src :global(.tok-c) {
    color: var(--tok-c);
    font-style: italic;
  }
  .src :global(.tok-s) {
    color: var(--tok-s);
  }
  .src :global(.tok-k) {
    color: var(--tok-k);
  }
  .src :global(.tok-n) {
    color: var(--tok-n);
  }
  @media (max-width: 600px) {
    .bar .close {
      order: -1;
      margin-right: 0;
      margin-left: -12px;
    }
  }
</style>
