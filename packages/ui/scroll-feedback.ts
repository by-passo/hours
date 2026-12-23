// A wheel or keyboard scroll doesn't hover the thumb. Capture native scroll
// events once for the whole document, including panels mounted after startup.
if (CSS.supports("selector(::-webkit-scrollbar-thumb)")) {
  const custom = matchMedia("(pointer: fine) and (forced-colors: none)");
  const pending = new Map<HTMLElement, number>();

  function idle(area: HTMLElement) {
    delete area.dataset.scrolling;
    pending.delete(area);
  }

  function onScroll({ target }: Event) {
    const area = target === document ? document.documentElement : target;
    if (!custom.matches || !(area instanceof HTMLElement)) return;
    const previous = pending.get(area);
    if (previous === undefined) area.dataset.scrolling = "";
    else window.clearTimeout(previous);
    const timer = window.setTimeout(() => idle(area), 450);
    pending.set(area, timer);
  }

  document.addEventListener("scroll", onScroll, { capture: true, passive: true });
  import.meta.hot?.dispose(() => {
    document.removeEventListener("scroll", onScroll, true);
    for (const [area, timer] of pending) {
      window.clearTimeout(timer);
      idle(area);
    }
  });
}
