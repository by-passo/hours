// Animate navigation, not form updates or time spent waiting for the server.
// The browser retains the outgoing picture; there is only one interactive form.
export function changeStep(update: () => void, back = false) {
  const move = async () => {
    update();
    // Qwik commits signal changes in a microtask. View transitions pause
    // requestAnimationFrame until this callback resolves.
    await Promise.resolve();
    const title = document.querySelector<HTMLElement>(".setup-body > :not([hidden]) h1, .import-flow h1");
    title?.focus({ preventScroll: true });
    title?.scrollIntoView({ block: "nearest" });
  };
  if (
    !document.startViewTransition ||
    matchMedia("(prefers-reduced-motion: reduce), (forced-colors: active)").matches
  ) {
    void move();
    return;
  }
  document.documentElement.dataset.stepDirection = back ? "back" : "next";
  document.startViewTransition(move);
}
