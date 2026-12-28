async function resumeWorkspace() {
  try {
    // A new visitor doesn't need the Auth client or the workspace bundle.
    if (!localStorage.length) return;
    const { workspaceAuth } = await import("./workspace-auth.ts");
    const { data } = await workspaceAuth().getSession();
    // This is only a navigation hint. The member API validates the token on every request.
    if (data.session) location.replace("/tracker");
  } catch {
    // Storage may be blocked. Leave the public page and its sign-in link usable.
  }
}
void resumeWorkspace();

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
