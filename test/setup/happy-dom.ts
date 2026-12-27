import { GlobalRegistrator } from "@happy-dom/global-registrator";

GlobalRegistrator.register();

// Happy DOM omits compatMode. Match the viewer's HTML doctype so KaTeX
// initializes its standards-mode renderer, just as it does in a browser.
if (document.compatMode === undefined) Object.defineProperty(document, "compatMode", { value: "CSS1Compat" });

// Deterministic fallbacks for APIs the viewer touches at init time.
const g = globalThis as Record<string, unknown>;
if (typeof g.matchMedia !== "function") {
  g.matchMedia = () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  });
}
if (typeof g.ResizeObserver !== "function") {
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
