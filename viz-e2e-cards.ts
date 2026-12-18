// End-to-end check of the cards view: build the fixture bundle, load the
// resulting viz.html over file:// in headless system Chrome (puppeteer-core,
// same pattern as viz-perf.ts), and assert the card layout through the
// window.__okf.cards automation handle. Dev-tree only — not part of `bun
// test` or CI (needs a local Chrome).
//
//   bun viz-e2e-cards.ts
//
// Exits nonzero on any failed assertion or page error.
import { existsSync } from "node:fs";
import { join } from "node:path";
import puppeteer, { type Page } from "puppeteer-core";
import type { CardLayout } from "./viz-app/cards/cardLayout";

const DEFAULT_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const FIXTURE = join(import.meta.dir, "test", "fixtures", "cards-bundle");
const HTML = join(FIXTURE, "knowledge", "viz.html");

let failures = 0;
const check = (name: string, ok: boolean, detail = "") => {
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${!ok && detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
};
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/* --- build the fixture ------------------------------------------------- */
console.log("building fixture bundle…");
const build = Bun.spawnSync(["bun", join(import.meta.dir, "okf.ts"), "viz"], {
  cwd: FIXTURE,
  stdout: "inherit",
  stderr: "inherit",
});
if (build.exitCode !== 0 || !existsSync(HTML)) {
  console.error("viz-e2e-cards: fixture build failed");
  process.exit(1);
}

/* --- drive Chrome ------------------------------------------------------ */
const executablePath = process.env.PUPPETEER_EXECUTABLE_PATH ?? DEFAULT_CHROME;
if (!existsSync(executablePath)) {
  console.error(`viz-e2e-cards: Chrome not found at ${executablePath} — set PUPPETEER_EXECUTABLE_PATH`);
  process.exit(1);
}
const browser = await puppeteer.launch({ executablePath, headless: true, args: ["--window-size=1400,900"] });

// The handle lives on window.__okf; page.evaluate can only return JSON.
const layout = (page: Page): Promise<CardLayout | null> =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  page.evaluate(() => JSON.parse(JSON.stringify((window as any).__okf.cards?.layout ?? null)));
const waitInteractive = (page: Page) =>
  page.waitForFunction(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    () => (window as any).__okf?.perf?.summary().some((e: { name: string }) => e.name === "viz:interactive"),
    { timeout: 15_000, polling: 50 },
  );
const settle = (page: Page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));
// Cards-view actions animate (420ms dome turn, 90ms-tau camera tween):
// wait for the motion store to report settled before asserting on poses.
const settleMotion = (page: Page) =>
  page.waitForFunction(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    () => (window as any).__okf.cards?.settled === true,
    { timeout: 5_000, polling: 25 },
  );
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const okf = <T>(page: Page, fn: string): Promise<T> => page.evaluate(`JSON.parse(JSON.stringify(${fn}))`) as any;

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 900 });
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));

  console.log("1. default load is the cards view (2 hops, horizontal); view=graph opts out");
  await page.goto("file://" + HTML);
  await waitInteractive(page);
  check("view is cards", (await okf(page, "window.__okf.view")) === "cards");
  check("no graph textures on cards startup", (await okf(page, "window.__okf.graph.labelTextureCount")) === 0);
  check(
    "scene anchors stay off the canvas child list",
    await page.evaluate(() => !!document.querySelector("#gl-host canvas > div[hidden]")),
  );
  const horizontal = async () => {
    const outgoing = (await layout(page))!.cards.filter((c) => c.lane === "out" && c.ring === 1);
    return outgoing.length > 0 && outgoing.every((c) => c.x === 320);
  };
  check("default remains horizontal with only 660px available", await horizontal());
  await page.click("#viewtoggle summary");
  await page.click("#flow button");
  await page.click("#second-hop button:last-child");
  await settleMotion(page);
  await page.reload();
  await waitInteractive(page);
  await settleMotion(page);
  check(
    "explicit horizontal layout survives reload",
    (await horizontal()) && (await page.evaluate(() => location.hash.includes("flow=h"))),
  );
  check(
    "compact preference survives reload",
    await page.$eval("#second-hop button:last-child", (el) => el.getAttribute("aria-pressed") === "true"),
  );
  await page.click("#viewtoggle summary");
  await page.click("#second-hop button");
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    location.hash = "";
  });
  await settleMotion(page);
  check("bare hash uses horizontal direction", await horizontal());
  check("bare hash on load (all defaults)", await page.evaluate(() => location.hash === ""));
  check(
    "hops control offers 2-hop then 1-hop, no off",
    await page.evaluate(
      () => [...document.querySelectorAll("#hops .seg")].map((b) => b.textContent!.trim()).join(",") === "2-hop,1-hop",
    ),
  );
  check(
    "view section: cards, 3D, then flow → ↓, then hops 2-hop 1-hop; neighbors control absent",
    await page.evaluate(
      () =>
        [...document.querySelectorAll("#viewtoggle .seg")].map((b) => b.textContent!.trim()).join(",") ===
          "cards,3D,→,↓,2-hop,1-hop,auto,labels,compact" && !document.querySelector("#isolate"),
    ),
  );
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).__okf.setView("graph");
  });
  await settle(page);
  check("hash carries view=graph", await page.evaluate(() => location.hash === "#?view=graph"));
  check("no cards handle in graph view", (await okf(page, "window.__okf.cards ?? null")) === null);

  // The rest of this script exercises the vertical flow at 1 hop (the
  // pre-default layout), entered through a deep link.
  console.log("2. cards view without a selection: synthetic root card");
  await page.evaluate(() => {
    location.hash = "#?isolate=1&flow=v";
  });
  await settleMotion(page);
  check("view is cards", (await okf(page, "window.__okf.view")) === "cards");
  check(
    "graph render path idle in cards mode (no bloom pass over the cards)",
    (await okf(page, "window.__okf.graph.renderPath")) === "idle",
  );
  let l = (await layout(page))!;
  check("root focus layout", l.rootFocus === true && l.byId[l.focusId]?.kind === "focus");
  check(
    "root out-row: concept cards first, then one dir card per bundle",
    (() => {
      const out = l.cards.filter((c) => c.lane === "out");
      const cards = out.filter((c) => c.kind === "card").map((c) => c.id);
      const dirs = out.filter((c) => c.kind === "dir").map((c) => c.id);
      return (
        cards.length === 9 &&
        cards.includes("hub") &&
        cards.includes("island") &&
        eq(dirs, [
          "computations",
          "decisions",
          "experiments",
          "glossary",
          "notes",
          "patterns",
          "playbooks",
          "references",
          "runbooks",
          "services",
        ])
      );
    })(),
    JSON.stringify(l.cards.map((c) => [c.id, c.kind])),
  );
  check(
    "root view has no in-row",
    l.cards.every((c) => c.lane !== "in"),
  );

  console.log("2a. the focused index.md reads in the details panel");
  check(
    "root focus renders the root index.md",
    await page.evaluate(() => document.querySelector("#panel .md-doc h3")?.textContent === "knowledge"),
  );
  const linked = await page.evaluate(() => {
    const a = document.querySelector('#panel a[data-bundle="decisions"]') as HTMLElement | null;
    a?.click();
    return !!a;
  });
  check("subdirectory listing links are bundle navigations", linked);
  await settleMotion(page);
  l = (await layout(page))!;
  check("panel link refocuses onto the bundle", l.focusId === "decisions");
  check(
    "bundle focus renders its own index.md",
    await page.evaluate(() => document.querySelector("#panel .md-doc h3")?.textContent === "decisions"),
  );
  await page.click("#panel .close");
  await settle(page);
  l = (await layout(page))!;
  check(
    "closing the index panel dismisses it without changing focus",
    l.focusId === "decisions" && (await page.evaluate(() => !document.querySelector("#panel"))),
  );
  await page.evaluate(() => {
    location.hash = "#?isolate=1&flow=v"; // back to the root focus (a clear, not a navigation)
  });
  await settleMotion(page);
  check(
    "a non-navigation clear keeps the panel dismissed",
    await page.evaluate(() => !document.querySelector("#panel")),
  );

  console.log("2b. dir cards are bundle indexes: click focuses the bundle, root card walks back");
  const dirPt = await okf<{ x: number; y: number }>(page, 'window.__okf.cards.project("decisions")');
  await page.mouse.click(dirPt.x, dirPt.y);
  await settleMotion(page);
  l = (await layout(page))!;
  check(
    "clicked dir card becomes the bundle focus",
    l.focusId === "decisions" && l.rootFocus === false && l.byId["decisions"]?.kind === "focus",
  );
  // A square slab reaching the face edges shows through the transparent
  // corners. Check the applied mesh sizes, not the inset formula itself.
  const size = await okf<{ face: number[]; backing: number[] } | null>(
    page,
    'window.__okf.cards.solidSize("decisions")',
  );
  const focus = l.byId["decisions"]!;
  check(
    "solid focus retains its full face and insets the backing 4 units on all sides",
    !!size && eq(size.face, [focus.w, focus.h]) && eq(size.backing, [focus.w - 8, focus.h - 8]),
    JSON.stringify(size),
  );
  check("root card sits in the in-row", l.byId[""]?.kind === "root" && l.byId[""]?.lane === "in");
  check(
    "bundle out-row lists the bundle's concepts",
    l.cards.filter((c) => c.lane === "out" && c.ring === 1).length === 18 && !!l.byId["decisions/adr-001"],
  );
  check("hash records the bundle focus", await page.evaluate(() => location.hash === "#b/decisions?isolate=1&flow=v"));
  const rootPt = await okf<{ x: number; y: number }>(page, 'window.__okf.cards.project("")');
  await page.mouse.click(rootPt.x, rootPt.y);
  await settleMotion(page);
  l = (await layout(page))!;
  check("clicking the root in-card returns to the root focus", l.rootFocus === true);

  console.log("2c. the root FOCUS card is inert — clicking it must not reset the hops");
  await page.evaluate(() => {
    const two = [...document.querySelectorAll("#hops .seg")].find((b) => b.textContent!.trim() === "2-hop");
    (two as HTMLElement).click();
  });
  await settleMotion(page);
  l = (await layout(page))!;
  const ring2Count = l.cards.filter((c) => c.ring === 2).length;
  check("root focus honors 2-hop", ring2Count > 0);
  const rootPx = await okf<{ x: number; y: number }>(page, 'window.__okf.cards.project("")');
  await page.mouse.click(rootPx.x, rootPx.y);
  await settleMotion(page);
  l = (await layout(page))!;
  check(
    'focus-card click is a no-op (the falsy "" id must not route to clearSelection)',
    l.rootFocus === true && l.cards.filter((c) => c.ring === 2).length === ring2Count,
  );
  await page.evaluate(() => {
    const one = [...document.querySelectorAll("#hops .seg")].find((b) => b.textContent!.trim() === "1-hop");
    (one as HTMLElement).click();
  });
  await settleMotion(page);

  console.log("3. focused layout: directional ring 1 (animated refocus)");
  const animatedDuringRefocus = await page.evaluate(
    () =>
      new Promise((resolve) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const okf = (window as any).__okf;
        okf.select("hub", false);
        // The retarget lands on the effect flush; probe one frame later,
        // well inside the 420ms dome turn.
        requestAnimationFrame(() => resolve(okf.cards.settled === false));
      }),
  );
  check("refocus starts a transition", animatedDuringRefocus === true);
  await settleMotion(page);
  check(
    "focus pose lands exactly at the pole (origin + lift)",
    await page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const okf = (window as any).__okf;
      const p = okf.cards.pose("hub");
      return okf.cards.progress === 1 && Math.abs(p.x) < 1e-3 && Math.abs(p.y) < 1e-3 && Math.abs(p.z - 6) < 1e-3;
    }),
  );
  l = (await layout(page))!;
  check("focus card centered", l.focusId === "hub" && l.byId["hub"]!.x === 0 && l.byId["hub"]!.y === 0);
  check(
    "in-links above (title-sorted, mutual joins in-row)",
    eq(
      l.cards.filter((c) => c.lane === "in").map((c) => c.id),
      ["both-e", "in-a", "in-b"],
    ) && l.cards.filter((c) => c.lane === "in").every((c) => c.y > 0),
  );
  check(
    "out-links below",
    eq(
      l.cards.filter((c) => c.lane === "out").map((c) => c.id),
      ["out-c", "out-d"],
    ) && l.cards.filter((c) => c.lane === "out").every((c) => c.y < 0),
  );
  check("island never appears", !l.byId["island"]);
  const twoWay = l.arrows.filter((a) => a.twoWay);
  check(
    "mutual link: one two-headed arrow in the in-row",
    twoWay.length === 1 && twoWay[0]!.fromId === "both-e" && twoWay[0]!.tailHead !== null,
  );
  check(
    "every arrow head points down (wings above tip)",
    l.arrows.every((a) => a.head.left.y > a.head.tip.y),
  );

  console.log("4. hops honored: 2-hop adds the directional second ring");
  await page.evaluate(() => {
    [...document.querySelectorAll("#hops .seg")]
      .find((b) => b.textContent!.trim() === "2-hop")!
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await settleMotion(page);
  l = (await layout(page))!;
  check(
    "2 hops is the default: isolate drops from the hash",
    await page.evaluate(() => !location.hash.includes("isolate") && !location.hash.includes("view=")),
  );
  check(
    "ring 2 above: in-of-in under its ring-1 parent",
    eq(
      l.cards.filter((c) => c.ring === 2 && c.lane === "in").map((c) => [c.id, c.parentId]),
      [["in2-f", "in-a"]],
    ),
  );
  check(
    "ring 2 below: out-of-out under its ring-1 parent",
    eq(
      l.cards.filter((c) => c.ring === 2 && c.lane === "out").map((c) => [c.id, c.parentId]),
      [["out2-g", "out-c"]],
    ),
  );
  await page.evaluate(() => {
    [...document.querySelectorAll("#hops .seg")]
      .find((b) => b.textContent!.trim() === "1-hop")!
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await settleMotion(page);
  l = (await layout(page))!;
  check(
    "1 hop: back to one ring",
    l.cards.every((c) => c.ring < 2),
  );
  check("hash carries isolate=1", await page.evaluate(() => location.hash.includes("isolate=1")));

  console.log("5. type filter drops cards (deep-link path)");
  await page.evaluate(() => {
    location.hash = "#c/hub?hide=Reference&isolate=1&flow=v";
  });
  await settleMotion(page);
  l = (await layout(page))!;
  check(
    "hidden type's card gone",
    !l.byId["out-c"] &&
      eq(
        l.cards.filter((c) => c.lane === "out").map((c) => c.id),
        ["out-d"],
      ),
  );
  await page.evaluate(() => {
    location.hash = "#c/hub?isolate=1&flow=v";
  });
  await settleMotion(page);

  console.log("6. real mouse click on a card refocuses");
  const p = await okf<{ x: number; y: number }>(page, 'window.__okf.cards.project("in-a")');
  await page.mouse.click(p.x, p.y);
  await settleMotion(page);
  l = (await layout(page))!;
  check("clicked card is the new focus", l.focusId === "in-a");
  check(
    "old focus flows out of the new one",
    l.cards.some((c) => c.id === "hub" && c.lane === "out"),
  );
  check("hash follows the refocus", await page.evaluate(() => location.hash === "#c/in-a?isolate=1&flow=v"));
  check(
    "cards that rolled out are gone after settle",
    (await okf(page, 'window.__okf.cards.pose("out-d") ?? null')) === null,
  );
  check(
    "panel inset honored: focus centers in the unobstructed region (camera tween settled)",
    await page.evaluate(() => {
      // viewport 1400, sidebar 280, open panel 460 -> center at (1400+280-460)/2.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const p = (window as any).__okf.cards.project("in-a");
      return Math.abs(p.x - 610) < 2;
    }),
  );

  console.log("6b. band scrolling on the mega-hub (wheel + drag under the mouse, no orbit)");
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).__okf.select("services/core-platform", false);
  });
  await settleMotion(page);
  // Resizing changes the visible band once, then only the camera eases.
  const resize = async (x: number) => {
    await page.hover("#panel .resizer");
    await page.mouse.down();
    await page.mouse.move(x, 400);
    await page.mouse.up();
    await settle(page);
  };
  const cameraProbe = () =>
    okf<{ builds: number; x: number }>(
      page,
      '({builds: window.__okf.cards.tubeBuilds, x: window.__okf.cards.project("services/core-platform").x})',
    );
  await resize(840);
  const start = await cameraProbe();
  await settleMotion(page);
  const end = await cameraProbe();
  check(
    "camera easing reuses connector tubes",
    Math.abs(start.x - end.x) > 1 && start.builds > 0 && start.builds === end.builds,
    JSON.stringify({ start, end }),
  );
  await resize(940);
  await settleMotion(page);
  l = (await layout(page))!;
  check(
    "mega-hub keeps every in-link on one scrollable band (no grid)",
    l.cards.filter((c) => c.lane === "in" && c.ring === 1).length === 29,
  );
  check(
    "focus keeps full scale on the mega-hub (zoom pinned at 1)",
    (await okf(page, "window.__okf.cards.zoom")) === 1,
  );
  const beforeScroll = await cameraProbe();
  const faces0 = await okf<number>(page, "window.__okf.cards.faceCount");
  check(
    "face textures are lazy: only window cards are textured on a hub",
    faces0 > 0 && faces0 <= 12,
    `faces=${faces0} of ${l.cards.length}`,
  );
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).__okf.cards.scrollBy("in", 1e9); // slam to the far end
  });
  check(
    "scrolling rebuilds visible tubes",
    (await okf<number>(page, "window.__okf.cards.tubeBuilds")) > beforeScroll.builds,
  );
  const facesEnd = await okf<number>(page, "window.__okf.cards.faceCount");
  check(
    "textures release behind the scroll (hysteresis keeps the count bounded)",
    facesEnd > 0 && facesEnd <= 16,
    `faces=${facesEnd}`,
  );
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const cards = (window as any).__okf.cards;
    cards.scrollBy("in", -cards.scroll.in); // back to dead center
  });
  const chipPx = await okf<{ lane: string; dir: number; x: number; y: number }[]>(page, "window.__okf.cards.chips()");
  const posChip = chipPx.find((c) => c.lane === "in" && c.dir === 1)!;
  await page.mouse.click(posChip.x, posChip.y);
  await settle(page);
  const scrollAfterChip = await okf<{ in: number }>(page, "window.__okf.cards.scroll");
  l = (await layout(page))!;
  check(
    "clicking an overflow chip pages the band and never resets the navigation",
    scrollAfterChip.in > 0 && l.focusId === "services/core-platform",
    JSON.stringify(scrollAfterChip),
  );
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const cards = (window as any).__okf.cards;
    cards.scrollBy("in", -cards.scroll.in);
  });
  check(
    "one-sided layout rebalances: focus rides below stage center (all links above, none below)",
    await page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const p = (window as any).__okf.cards.project("services/core-platform");
      return p.y > 900 / 2 + 40;
    }),
  );
  type Ovf = { lane: string; dir: number; count: number }[];
  const ovf = await okf<Ovf>(page, "window.__okf.cards.overflow");
  const neg0 = ovf.find((o) => o.lane === "in" && o.dir === -1)?.count ?? 0;
  const pos0 = ovf.find((o) => o.lane === "in" && o.dir === 1)?.count ?? 0;
  check(
    "overflow chips flag hidden cards on both band edges",
    neg0 > 0 && pos0 > 0 && neg0 + pos0 < 29,
    JSON.stringify(ovf),
  );
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).__okf.cards.scrollBy("in", 232); // exactly one card pitch
  });
  const ovf2 = await okf<Ovf>(page, "window.__okf.cards.overflow");
  check(
    "chip counts track the scroll",
    (ovf2.find((o) => o.lane === "in" && o.dir === -1)?.count ?? 0) === neg0 + 1 &&
      (ovf2.find((o) => o.lane === "in" && o.dir === 1)?.count ?? 0) === pos0 - 1,
    JSON.stringify(ovf2),
  );
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).__okf.cards.scrollBy("in", -232);
  });
  const focusBefore = await okf<{ x: number; y: number }>(page, 'window.__okf.cards.project("services/core-platform")');
  // Wheel over the in-band (above the focus card).
  await page.mouse.move(focusBefore.x, focusBefore.y - 220);
  await page.mouse.wheel({ deltaY: 400 });
  const afterWheel = await okf<{ in: number; out: number }>(page, "window.__okf.cards.scroll");
  check("wheel over the in-band scrolls it", Math.abs(afterWheel.in) > 50);
  check("wheel never scrolls the other band", afterWheel.out === 0);
  const focusAfter = await okf<{ x: number; y: number }>(page, 'window.__okf.cards.project("services/core-platform")');
  check(
    "the focus card never moves while scrolling",
    Math.hypot(focusAfter.x - focusBefore.x, focusAfter.y - focusBefore.y) < 1,
  );
  // Drag the in-band: content follows the pointer; a drag never selects.
  await page.mouse.move(focusBefore.x, focusBefore.y - 220);
  await page.mouse.down();
  await page.mouse.move(focusBefore.x + 180, focusBefore.y - 220, { steps: 6 });
  await page.mouse.up();
  const afterDrag = await okf<{ in: number; out: number }>(page, "window.__okf.cards.scroll");
  check("dragging the band scrolls it", Math.abs(afterDrag.in - afterWheel.in) > 50);
  check("a band drag never selects", (await layout(page))!.focusId === "services/core-platform");
  // A sub-threshold press on a visible band card still selects, and resets
  // the scroll. Pick whichever in-card currently sits nearest the window
  // center (long bands fade their far cards out).
  const centerCard = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const okf = (window as any).__okf;
    const inCards = okf.cards.layout.cards.filter(
      (c: { lane: string; ring: number }) => c.lane === "in" && c.ring === 1,
    );
    const scrolled = okf.cards.scroll.in;
    inCards.sort((a: { x: number }, b: { x: number }) => Math.abs(a.x - scrolled) - Math.abs(b.x - scrolled));
    const id = inCards[0].id;
    return { id, px: okf.cards.project(id) };
  });
  await page.mouse.move(centerCard.px.x, centerCard.px.y);
  await page.mouse.down();
  await page.mouse.move(centerCard.px.x + 2, centerCard.px.y + 1);
  await page.mouse.up();
  await settleMotion(page);
  check("a sub-threshold press still selects", (await layout(page))!.focusId === centerCard.id);
  const scrollAfter = await okf<{ in: number; out: number }>(page, "window.__okf.cards.scroll");
  check("refocus resets band scrolls", scrollAfter.in === 0 && scrollAfter.out === 0);
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).__okf.select("in-a", false);
  });
  await settleMotion(page);

  console.log("6c. flow toggle reorients the layout with an animated transition");
  const animatedFlowToggle = await page.evaluate(
    () =>
      new Promise((resolve) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const okf = (window as any).__okf;
        okf.setFlow("h");
        requestAnimationFrame(() => resolve(okf.cards.settled === false));
      }),
  );
  check("flow toggle animates cards to their new positions", animatedFlowToggle === true);
  await settleMotion(page);
  l = (await layout(page))!;
  check(
    "horizontal flow: in-links left, out-links right",
    l.cards.filter((c) => c.lane === "in").every((c) => c.x < 0) &&
      l.cards.filter((c) => c.lane === "out").every((c) => c.x > 0) &&
      l.byId[l.focusId]!.x === 0,
  );
  check("manual horizontal mode encodes flow=h", await page.evaluate(() => location.hash.includes("flow=h")));
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).__okf.setFlow("v");
  });
  await settleMotion(page);
  check("back to vertical: hash carries flow=v", await page.evaluate(() => location.hash.includes("flow=v")));

  console.log("7. reload restores the cards view from the URL");
  await page.evaluateOnNewDocument(() => {
    const observe = () => {
      if (!performance.getEntriesByName("viz:mount").length) return requestAnimationFrame(observe);
      if (document.querySelector("#panel .crumb.title") && !document.querySelector("#gl-host canvas"))
        performance.mark("panel-before-canvas");
    };
    requestAnimationFrame(observe);
  });
  await page.reload();
  await waitInteractive(page);
  await settleMotion(page);
  l = (await layout(page))!;
  check(
    "deep-linked panel precedes WebGL, then the canvas mounts",
    await page.evaluate(
      () =>
        performance.getEntriesByName("panel-before-canvas").length === 1 && !!document.querySelector("#gl-host canvas"),
    ),
  );
  check("view + focus survive reload", (await okf(page, "window.__okf.view")) === "cards" && l.focusId === "in-a");

  console.log("7b. prefers-reduced-motion snaps refocus");
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  // Remount the cards scene so the motion store re-reads the media query.
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const okf = (window as any).__okf;
    okf.setView("graph");
    okf.setView("cards");
  });
  await settleMotion(page);
  check(
    "reduced motion: refocus settles on the same tick",
    await page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const okf = (window as any).__okf;
      okf.select("hub", false);
      return okf.cards.settled === true;
    }),
  );
  await page.emulateMediaFeatures([]);

  console.log("7c. bundle deep link applies and survives reload");
  await page.evaluate(() => {
    location.hash = "#b/notes";
  });
  await settleMotion(page);
  l = (await layout(page))!;
  check("hash navigation focuses the bundle", l.focusId === "notes");
  await page.reload();
  await waitInteractive(page);
  await settleMotion(page);
  l = (await layout(page))!;
  check("bundle focus survives reload", (await okf(page, "window.__okf.view")) === "cards" && l.focusId === "notes");

  console.log("8. toggle back to the 3D graph");
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).__okf.setView("graph");
  });
  await settle(page);
  check("graph active again", (await okf(page, "window.__okf.graph.active")) === true);
  check("cards handle removed", (await okf(page, "window.__okf.cards ?? null")) === null);
  check("graph renders through its composer", (await okf(page, "window.__okf.graph.renderPath")) === "composer");

  console.log("9. settings live in Explorer on narrow screens");
  for (const width of [390, 600, 720, 800, 940]) {
    await page.goto("about:blank");
    await page.setViewport({ width, height: 800 });
    await page.goto("file://" + HTML + "#b/notes");
    await page.waitForSelector("#reader", { timeout: 5000 });
    check(
      `reader starts collapsed at ${width}px`,
      await page.$eval("#reader", (b) => b.getAttribute("aria-expanded") === "false"),
    );
    await page.click("#reader");
    await page.waitForSelector("#panel", { visible: true, timeout: 5000 });
    if (width <= 600) {
      check(
        `phone reader fills ${width}px without a resize handle`,
        await page.$eval(
          "#panel",
          (el) =>
            el.getBoundingClientRect().width === innerWidth &&
            el.querySelector(".resizer")!.getClientRects().length === 0,
        ),
      );
    }
    check(`reader has the narrow workspace to itself at ${width}px`, !(await page.$("#side")));
    check(`reader has no floating settings at ${width}px`, !(await page.$("#theme-toggle,#about-badge,#settings")));
    await page.click("#panel .close");
    check(
      `panel dismissed at ${width}px`,
      await page.evaluate(() => !document.querySelector("#panel")?.getClientRects().length),
    );
    if (width <= 600) {
      // A bundle index has a flat explorer; select a linked document to exercise the stems.
      await page.evaluate(() => {
        location.hash = "#c/hub";
      });
      await page.click("#explorer");
      await page.waitForSelector("#list .stem path", { timeout: 5000 });
      check(
        `phone explorer fills ${width}px`,
        await page.$eval("#side", (el) => el.getBoundingClientRect().width === innerWidth),
      );
      check(
        `phone tree rows are at least 44px at ${width}px`,
        await page.$eval("#list a", (el) => el.getBoundingClientRect().height >= 44),
      );
      check(
        `first-child stems reach the parent dot at ${width}px`,
        await page.evaluate(() => {
          const trunks = [...document.querySelectorAll("#list .stem .trunk")];
          return (
            trunks.length > 0 &&
            trunks.every((trunk) => {
              const dot = trunk
                .closest(".kids")!
                .previousElementSibling!.querySelector(".dot")!
                .getBoundingClientRect();
              const line = trunk.getBoundingClientRect();
              return (
                Math.abs(line.top - dot.bottom) < 0.5 &&
                Math.abs(line.left + line.width / 2 - dot.left - dot.width / 2) < 0.5
              );
            })
          );
        }),
      );
      await page.click("#settings");
      await page.click(".appearance button:last-child");
      check(
        `phone settings apply dark at ${width}px`,
        await page.evaluate(() => document.documentElement.style.colorScheme === "dark"),
      );
      await page.click(".appearance button:first-child");
      check(
        `System releases the theme override at ${width}px`,
        await page.evaluate(
          () => !document.documentElement.style.colorScheme && localStorage.getItem("okfVizTheme") === null,
        ),
      );
      await page.focus(".preferences .about");
      await page.keyboard.press("Enter");
      await page.waitForSelector(".overlay .close:focus", { timeout: 4000 });
      await page.keyboard.press("Tab");
      check(
        `Tab stays inside About at ${width}px`,
        await page.evaluate(() => !!document.activeElement?.closest(".overlay")),
      );
      await page.keyboard.down("Shift");
      await page.keyboard.press("Tab");
      await page.keyboard.up("Shift");
      check(`Shift+Tab returns to Close at ${width}px`, !!(await page.$(".overlay .close:focus")));
      await page.focus(".preferences .about");
      check(`Settings is inert while About is open at ${width}px`, !!(await page.$(".overlay .close:focus")));
      await page.keyboard.press("Enter");
      await page.waitForSelector(".preferences .about:focus", { timeout: 4000 });
      check(`Close returns to Settings at ${width}px`, !(await page.$(".overlay")));
      await page.keyboard.press("Enter");
      await page.waitForSelector(".overlay .close:focus", { timeout: 4000 });
      await page.click(".overlay [role=tab]:last-child");
      await page.click(".overlay details.lic:last-child summary");
      check(
        `Settings opens an embedded license at ${width}px`,
        await page.$eval(".overlay details.lic[open] pre", (el) => !!el.textContent?.trim()),
      );
      await page.keyboard.press("Escape");
      await page.waitForSelector(".preferences .about:focus", { timeout: 4000 });
      check(
        `Escape returns to Settings at ${width}px`,
        !!(await page.$('dialog[open][aria-label="Settings"]')) && !(await page.$(".overlay")),
      );
      await page.click("dialog[open] .action");
      await page.click(".filters");
      await page.click(".chips button");
      await page.keyboard.press("Escape");
      await page.click(".filters");
      check(
        `Escape discards phone filter draft at ${width}px`,
        !(await page.$('.chips button[aria-pressed="true"]')) && !(await page.$(".applied")),
      );
      await page.click("dialog[open] .leading");
      // The isolated Hub tree is short; give it a scrollable viewport.
      await page.setViewport({ width, height: 400 });
      await page.$eval("#side .scroll", (el) => (el.scrollTop = 100));
      await settle(page);
      const treeTop = await page.$eval("#side .scroll", (el) => el.scrollTop);
      await page.click("#cards-tab");
      await page.click("#explorer");
      check(
        `Explore keeps its tree offset at ${width}px`,
        treeTop > 0 && (await page.$eval("#side .scroll", (el) => el.scrollTop)) === treeTop,
      );
      const rowAtCenter = () =>
        page.$eval("#side .scroll", (el) => {
          const r = el.getBoundingClientRect();
          return document.elementFromPoint(r.left + 80, r.top + r.height / 2)?.closest("a")?.dataset.id;
        });
      const originalRow = await rowAtCenter();
      const row = `#list a[data-id="${originalRow}"]`;
      const title = await page.$eval(row, (el) => el.textContent?.trim());
      const treeRestored = async () =>
        (await rowAtCenter()) === originalRow &&
        (await page.$eval("#list a", (el) => el.dataset.id === "hub")) &&
        (await page.$eval("#side .scroll", (el) => el.scrollTop)) === treeTop;
      const opened = async () =>
        page.evaluate(
          ({ id, title }) =>
            location.hash === "#c/" + id &&
            !!document.querySelector("#panel")?.getClientRects().length &&
            document.querySelector("#panel .crumb.title")?.textContent?.trim() === title,
          { id: originalRow, title },
        );
      await page.click(row);
      await page.waitForSelector("#panel", { visible: true, timeout: 4000 });
      check(
        `Tree opens the clicked document at ${width}px`,
        !!originalRow && originalRow !== "hub" && (await opened()),
      );
      await page.setViewport({ width: 844, height: 390 });
      await settle(page);
      await page.setViewport({ width, height: 400 });
      await settle(page);
      await page.click("#panel .close");
      check(
        `Reader Back restores the original tree after rotation at ${width}px`,
        (await treeRestored()) && !!(await page.$(row + '[aria-current="true"]')),
      );
      await page.setViewport({ width: 844, height: 390 });
      await settle(page);
      await page.setViewport({ width, height: 400 });
      await settle(page);
      check(`Rotating the mounted Explorer preserves its original offset at ${width}px`, await treeRestored());
      await page.$eval("#side .scroll", (el) => (el.scrollTop = 0));
      await settle(page);
      await page.goBack();
      await settle(page);
      check(
        `Browser Back restores an already mounted tree at ${width}px`,
        (await treeRestored()) && !!(await page.$('#list [data-id="hub"][aria-current="true"]')),
      );
      await page.click("#cards-tab");
      await page.goForward();
      await settle(page);
      check(`Forward reopens the tree document at ${width}px`, await opened());
      await page.click("#panel .close");
      check(`Intervening Cards tab does not replace the reader origin at ${width}px`, await treeRestored());
      await page.setViewport({ width, height: 800 });
      await page.type("#q", "adr");
      const hit = '[data-hit="concept:decisions/adr-015"]';
      await page.waitForSelector(hit, { timeout: 4000 });
      await page.$eval(hit, (el) => el.scrollIntoView({ block: "center" }));
      const scrollTop = () => page.$eval("#side .scroll", (el) => el.scrollTop);
      const scrolled = await scrollTop();
      check(
        `Search has scrolled past its first hit at ${width}px`,
        scrolled > 0 &&
          (await page.$eval(
            "#results [data-hit]",
            (el) => el.getBoundingClientRect().bottom < el.closest(".scroll")!.getBoundingClientRect().top,
          )),
      );
      await page.focus(hit);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));
      const y = await page.$eval(hit, (el) => el.getBoundingClientRect().y);
      await page.keyboard.press("Enter");
      await page.waitForSelector("#panel", { visible: true, timeout: 4000 });
      await page.goBack();
      await settle(page);
      check(`First browser return focuses the keyboard hit at ${width}px`, !!(await page.$(hit + ":focus")));
      await page.goForward();
      await page.setViewport({ width, height: 400 });
      await page.goBack();
      await settle(page);
      check(
        `Repeated Back restores visible keyboard focus after shrink at ${width}px`,
        await page.$eval(hit, (el) => {
          const r = el.getBoundingClientRect();
          const list = el.closest(".scroll")!.getBoundingClientRect();
          return document.activeElement === el && r.top < list.bottom && r.bottom > list.top;
        }),
      );
      await page.focus("#q");
      await page.keyboard.press("End");
      await page.keyboard.type("-");
      await settle(page);
      check(
        `Edited query starts at the top of a long list at ${width}px`,
        (await scrollTop()) === 0 && (await page.$eval(hit, (el) => el.getBoundingClientRect().top > innerHeight)),
      );
      await page.goForward();
      await page.goBack();
      await settle(page);
      check(
        `Edited search drops the prior focus and offset at ${width}px`,
        (await scrollTop()) === 0 &&
          !(await page.$(hit + ":focus")) &&
          (await page.$eval("input#q", (el) => el.value === "adr-")) &&
          (await page.evaluate(() => !JSON.stringify(history.state).includes('"top":'))),
      );
      await page.setViewport({ width, height: 800 });
      await page.goForward();
      await settle(page);
      await page.click("#panel .close");
      check(
        `Back restores the keyboard result without moving it at ${width}px`,
        await page.$eval(
          hit,
          (el, top) => document.activeElement === el && Math.abs(el.getBoundingClientRect().y - top) < 1,
          y,
        ),
      );
      await page.focus("#q");
      await page.keyboard.press("Enter");
      await page.waitForSelector("#panel", { visible: true, timeout: 4000 });
      await page.click("#panel .close");
      check(
        `Back from Search Enter restores the input and deep scroll at ${width}px`,
        !!(await page.$("#q:focus")) && Math.abs((await scrollTop()) - scrolled) < 1,
      );
      await page.$eval(hit, (el) => {
        el.scrollIntoView({ block: "end" });
        (el as HTMLElement).focus({ preventScroll: true });
      });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));
      const oldTop = await page.$eval(hit, (el) => el.getBoundingClientRect().top);
      await page.keyboard.press("Enter");
      await page.waitForSelector("#panel", { visible: true, timeout: 4000 });
      await page.setViewport({ width, height: 400 });
      await page.click("#panel .close");
      check(
        `Back reveals the focused hit after a height change at ${width}px`,
        await page.$eval(
          hit,
          (el, previous) => {
            const list = el.closest(".scroll")!.getBoundingClientRect();
            const row = el.getBoundingClientRect();
            return (
              previous > list.bottom && document.activeElement === el && row.top < list.bottom && row.bottom > list.top
            );
          },
          oldTop,
        ),
      );
      await page.setViewport({ width, height: 800 });
      await page.click(".filters");
      await page.click('.chips button[data-type="Decision"]');
      await page.click("dialog[open] .apply");
      await settle(page);
      const searchHash = await page.evaluate(() => location.hash);
      const result = '[data-hit="concept:decisions/adr-014"]';
      await page.$eval(result, (el) => el.scrollIntoView({ block: "center" }));
      await settle(page);
      const departure = await scrollTop();
      await page.click(result);
      const resultHash = await page.evaluate(() => location.hash);
      check(
        `Search opens ADR-014 from a scrolled list at ${width}px`,
        searchHash.includes("hide=") &&
          departure > 0 &&
          resultHash.startsWith("#c/decisions/adr-014?") &&
          (await page.$eval("#panel", (el) => el.clientHeight > 0)),
      );
      await page.click("#panel .close");
      await page.$eval("#side .scroll", (el) => (el.scrollTop = 0));
      await settle(page);
      check(`Search cache changed before Back at ${width}px`, (await scrollTop()) === 0);
      await page.goBack();
      await page.waitForSelector("#results", { timeout: 4000 });
      check(
        `Back restores phone search and original offset at ${width}px`,
        (await scrollTop()) === departure &&
          (await page.$eval("input#q", (el) => el.value === "adr")) &&
          (await page.evaluate(() => location.hash)) === searchHash,
      );
      await page.focus("#q");
      await page.keyboard.press("Escape");
      await page.type("#q", "hub");
      await page.goForward();
      await page.waitForSelector("#panel", { visible: true, timeout: 4000 });
      check(`Forward reopens the result at ${width}px`, (await page.evaluate(() => location.hash)) === resultHash);
      await page.goBack();
      await settle(page);
      check(
        `An edited search remains an Explorer visit at ${width}px`,
        !!(await page.$("#results")) && (await page.$eval("input#q", (el) => el.value === "hub")),
      );
      await page.click("#cards-tab");
      check(
        `phone layout controls are directly available at ${width}px`,
        await page.evaluate(
          () =>
            document.querySelectorAll(".layout-icons button").length === 7 &&
            !document.querySelector("#maximize, #restore, #viewtoggle"),
        ),
      );

      check(
        `phone returns to cards at ${width}px`,
        await page.$eval("#cards-tab", (el) => el.getAttribute("aria-pressed") === "true"),
      );
      check(
        `phone canvas has no floating settings at ${width}px`,
        !(await page.$("#theme-toggle,#about-badge,#settings")),
      );
      continue;
    }
    if (!(await page.$("#settings"))) await page.click("#explorer");
    await page.click("#settings");
    await page.click(".appearance button:last-child");
    check(
      `desktop gear applies dark at ${width}px`,
      await page.evaluate(() => document.documentElement.style.colorScheme === "dark"),
    );
    await page.click(".appearance button:first-child");
    await page.keyboard.press("Escape");
    check(`Escape keeps Explorer open at ${width}px`, !!(await page.$("#settings")) && !(await page.$("dialog[open]")));
  }
  await page.goto("about:blank");
  await page.setViewport({ width: 390, height: 844 });
  await page.goto("file://" + HTML + "#c/hub");
  await waitInteractive(page);
  await settleMotion(page);
  const vertical = async () => (await layout(page))!.cards.some((c) => c.ring === 1 && Math.abs(c.y) === 180);
  check(
    "phone opens in vertical flow without rewriting the link",
    (await vertical()) && (await page.evaluate(() => location.hash === "#c/hub")),
  );
  await page.setViewport({ width: 844, height: 390 });
  await settleMotion(page);
  check("rotation preserves the initial phone direction", await vertical());
  await page.setViewport({ width: 390, height: 844 });
  await page.click('[aria-label="Left to right"]');
  await settleMotion(page);
  await page.reload();
  await waitInteractive(page);
  await settleMotion(page);
  check("explicit horizontal phone link wins over the phone default", await horizontal());

  console.log("9a. phone visits keep their own origins across changes to the current tab");
  await page.goto("about:blank");
  await page.setViewport({ width: 390, height: 800 });
  await page.goto("file://" + HTML + "#c/hub");
  await page.waitForSelector("#explorer");
  await page.click("#explorer");
  await page.click('#list a[data-id="out-c"]');
  await page.click("#graph-tab");
  check("3D changes the reader entry in place", await page.evaluate(() => location.hash === "#c/out-c?view=graph"));
  await page.goBack();
  await page.waitForSelector('#list a[data-id="hub"][aria-current="true"]', { timeout: 4000 });
  await page.goForward();
  await settle(page);
  check(
    "Forward restores Read after a view change",
    await page.evaluate(
      () => location.hash === "#c/out-c?view=graph" && !!document.querySelector("#panel")?.clientHeight,
    ),
  );
  await page.goBack();
  await page.waitForSelector('#list a[data-id="hub"][aria-current="true"]', { timeout: 4000 });
  await page.click('#list a[data-id="hub"]');
  await page.click('#body-md a[data-node="out-d"]');
  check("the pinned document opens a linked reader", await page.evaluate(() => location.hash === "#c/out-d"));
  await page.click("#panel .close");
  await page.waitForFunction(() => location.hash === "#c/hub", { timeout: 4000 });
  check(
    "Back returns to the pinned reader, not its old Explorer marker",
    await page.evaluate(() => !!document.querySelector("#panel")?.clientHeight && !document.querySelector("#side")),
  );
  await page.click("#panel .close");
  check("the pinned reader still returns to Explore", !!(await page.$('#list a[data-id="hub"][aria-current="true"]')));

  await page.click('#list a[data-id="out-c"]');
  // The small fixture has bundle links only at the root. Use the reader's
  // normal delegated bundle action in this concept, not a direct state call.
  await page.$eval("#body-md", (el) => {
    const link = document.createElement("a");
    link.href = "#b/notes";
    link.dataset.bundle = "notes";
    link.textContent = "Notes";
    el.append(link);
  });
  await page.click('#body-md a[data-bundle="notes"]');
  for (const step of ["link", "Forward"]) {
    if (step === "Forward") {
      await page.goBack();
      await page.goForward();
    }
    await page.click("#explorer");
    check(
      `Bundle ${step} releases the isolated tree`,
      await page.evaluate(
        () =>
          location.hash === "#b/notes" &&
          !document.querySelector("#list .stem") &&
          !!document.querySelector('#list a[data-id="notes/note-1"]'),
      ),
    );
  }
  // Simulate browsers without navigation.currentEntry for this document only.
  await page.goto("about:blank");
  await page.setViewport({ width: 390, height: 400 });
  await page.goto("file://" + HTML + "#c/hub");
  await page.waitForSelector("#explorer");
  await page.evaluate(() => Object.defineProperty(window, "navigation", { value: undefined, configurable: true }));
  await page.click("#explorer");
  await page.$eval("#side .scroll", (el) => (el.scrollTop = 100));
  await settle(page);
  const liveTop = await page.$eval("#side .scroll", (el) => el.scrollTop);
  const liveRow = await page.$eval("#side .scroll", (el) => {
    const r = el.getBoundingClientRect();
    return document.elementFromPoint(r.left + 80, r.top + r.height / 2)?.closest("a")?.dataset.id;
  });
  await page.click(`#list a[data-id="${liveRow}"]`);
  check(
    "fallback opens a different row from a scrolled tree",
    liveTop > 0 &&
      !!liveRow &&
      liveRow !== "hub" &&
      (await page.evaluate((id) => !window.navigation && location.hash === "#c/" + id, liveRow)),
  );
  await page.goBack();
  await page.waitForSelector('#list a[data-id="hub"][aria-current="true"]', { timeout: 4000 });
  check(
    "without the Navigation API Back restores the live tree without serializing its position",
    (await page.$eval("#side .scroll", (el) => el.scrollTop)) === liveTop &&
      (await page.evaluate(() => !JSON.stringify(history.state).includes('"top":'))),
  );
  console.log("9b. browser Back and Forward restore each reader visit");
  for (const width of [1440, 390]) {
    // The shared page can already be at Chromium's 50-entry history cap.
    const page = await browser.newPage();
    page.on("pageerror", (e) => pageErrors.push(String(e)));
    await page.setViewport({ width, height: 800 });
    await page.goto("file://" + HTML + "#c/hub");
    await page.waitForSelector("#reader");
    if (width === 390) await page.click("#reader");
    // Make the small linked fixture scrollable without changing its contents.
    await page.addStyleTag({ content: "#body-md { padding-block: 650px; }" });
    const link = '#body-md a[data-node="out-c"]';
    await page.waitForSelector(link, { visible: true, timeout: 4000 });
    const scrollTo = async (y: number) => {
      await page.$eval("#panel", (el, top) => (el.scrollTop = top), y);
      await settle(page);
    };
    const top = () => page.$eval("#panel", (el) => el.scrollTop);
    const length = await page.evaluate(() => history.length);
    await scrollTo(480);
    if (width === 1440) {
      await page.type("#q", "hub");
      await settle(page);
      check(
        "desktop query replaces the entry without panel metadata",
        await page.evaluate(() => location.hash.includes("q=hub") && history.state === null),
      );
    }
    await page.click(link);
    await settle(page);
    check(
      `fresh reader link starts at the top at ${width}px`,
      (await top()) === 0 && (await page.evaluate(() => location.hash.split("?")[0] === "#c/out-c")),
    );
    await scrollTo(280);
    if (width === 390) {
      // Click the visible sticky control without automation scrolling its parent.
      const arrow = await page.$eval("#panel .close", (el) => {
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
      await page.mouse.click(arrow.x, arrow.y);
      await page.waitForFunction(() => location.hash === "#c/hub", { timeout: 4000 });
      await settle(page);
      check(
        "reader arrow retraces the link at its original offset",
        (await top()) === 480 && (await page.$eval("#panel", (el) => el.clientHeight > 0)),
      );
      await page.goForward();
      await settle(page);
      check(
        "Forward after reader Back keeps the linked offset and history length",
        (await top()) === 280 && (await page.evaluate(() => history.length)) === length + 1,
        `scroll=${await top()}, history=${length} → ${await page.evaluate(() => history.length)}`,
      );
    }
    await page.goBack();
    await settle(page);
    check(`Back restores the previous reader offset at ${width}px`, (await top()) === 480);
    await page.goForward();
    await settle(page);
    check(
      `Forward restores the next offset without extra entries at ${width}px`,
      (await top()) === 280 && (await page.evaluate(() => history.length)) === length + 1,
      `scroll=${await top()}, history=${length} → ${await page.evaluate(() => history.length)}`,
    );
    await page.close();
  }
  console.log("10. viewer typography respects the browser's default font size");
  const cdp = await page.createCDPSession();
  await page.setViewport({ width: 1400, height: 900 });
  for (const standard of [16, 24]) {
    await page.goto("about:blank");
    await cdp.send("Page.setFontSizes", { fontSizes: { standard } });
    await page.goto("file://" + HTML + "#c/hub");
    await page.waitForSelector("#body-md p", { visible: true, timeout: 5000 });
    check(
      `reader and tree scale at ${standard}px without detaching stems`,
      await page.evaluate((size) => {
        const prose = getComputedStyle(document.querySelector("#body-md p")!);
        const rows = [...document.querySelectorAll<SVGPathElement>("#list .stem path")];
        return (
          parseFloat(prose.fontSize) === (size * 15) / 16 &&
          parseFloat(prose.lineHeight) === (size * 29.25) / 16 &&
          parseFloat(prose.marginBottom) === (size * 18) / 16 &&
          rows.length > 0 &&
          rows.every((path) => {
            const link = path.closest("svg")!.nextElementSibling!;
            const dot = link.querySelector(".dot")!.getBoundingClientRect();
            const tip = path.getPointAtLength(path.getTotalLength()).matrixTransform(path.getScreenCTM()!);
            return (
              parseFloat(getComputedStyle(link).fontSize) === (size * 14) / 16 &&
              Math.abs(tip.y - dot.top - dot.height / 2) < 0.5
            );
          })
        );
      }, standard),
    );
  }
  check("no page errors", pageErrors.length === 0, pageErrors.join("; "));
} finally {
  await browser.close();
}

if (failures) {
  console.error(`\nviz-e2e-cards: ${failures} assertion(s) FAILED`);
  process.exit(1);
}
console.log("\nviz-e2e-cards: all assertions passed");
