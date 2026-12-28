const trackerLabel = document.getElementById("tracker-label")!;
let auth: ReturnType<typeof import("./workspace-auth.ts").workspaceAuth> | undefined;

async function updateTrackerLabel() {
  try {
    // A new visitor doesn't need the Auth client or the workspace bundle.
    if (!auth && localStorage.length) {
      const { workspaceAuth } = await import("./workspace-auth.ts");
      auth ??= workspaceAuth();
    }
    // A saved session only changes the label. The tracker verifies access after the visitor chooses to open it.
    trackerLabel.textContent = (await auth?.getSession())?.data.session ? "Open tracker" : "Sign in";
  } catch {
    trackerLabel.textContent = "Sign in";
  }
}
// Back navigation can restore this page from before sign-in. Another tab can also change the session.
window.addEventListener("pageshow", updateTrackerLabel);
window.addEventListener("storage", updateTrackerLabel);

const hour = document.getElementById("hour")!;
const minute = document.getElementById("minute")!;
const second = document.getElementById("second")!;
function showTime() {
  const now = new Date();
  const minutes = now.getMinutes() + now.getSeconds() / 60;
  hour.setAttribute("transform", `rotate(${now.getHours() * 30 + minutes / 2})`);
  minute.setAttribute("transform", `rotate(${minutes * 6})`);
  second.setAttribute("transform", `rotate(${now.getSeconds() * 6})`);
}
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let interval: number | undefined;
function syncClock() {
  clearInterval(interval);
  if (document.hidden) return;
  showTime();
  if (!reduced.matches) interval = window.setInterval(showTime, 1000);
}
document.addEventListener("visibilitychange", syncClock);
reduced.addEventListener("change", syncClock);
syncClock();
