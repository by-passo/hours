import { component$, Slot, useSignal, useVisibleTask$, type JSXChildren } from "@qwik.dev/core";
import { Icon, X } from "../../../packages/ui/icon.tsx";
import "./notification-tray.css";

type Props = {
  label: string;
  title: string;
  message: string;
  progress?: { completed: number; total: number };
  timeout?: number;
  dismiss$: () => void;
  exiting: boolean;
  children?: JSXChildren;
};

export const NotificationTray = component$((props: Props) => {
  const bar = useSignal<HTMLElement>();
  const paused = useSignal(false);
  useVisibleTask$(
    ({ cleanup }) => {
      const element = bar.value!;
      // The account label can wrap, and folding the rail stacks the sign-out button.
      const owner = element.closest(".shell")?.querySelector(".workspace-owner");
      if (!owner) return;
      const observer = new ResizeObserver(([entry]) => {
        element.style.setProperty("--owner-height", `${entry.borderBoxSize[0].blockSize}px`);
      });
      observer.observe(owner, { box: "border-box" });
      cleanup(() => observer.disconnect());
    },
    { strategy: "document-ready" }
  );
  useVisibleTask$(({ track, cleanup }) => {
    const delay = track(() => props.timeout);
    if (!delay || track(paused) || track(() => props.exiting)) return;
    const timer = window.setTimeout(() => props.dismiss$(), delay);
    cleanup(() => window.clearTimeout(timer));
  });
  const { progress, label, title, message, exiting } = props;
  return (
    <section
      ref={bar}
      class="notification-tray"
      aria-label={label}
      inert={exiting}
      onMouseEnter$={() => (paused.value = true)}
      onMouseLeave$={() => (paused.value = false)}
      onFocusIn$={() => (paused.value = true)}
      onFocusOut$={() => (paused.value = false)}
    >
      <div class="notification-bar">
        <div class="notification-content" role="status" aria-atomic="true">
          <div class="notification-text">
            <strong>{title}</strong>
            <span>{message}</span>
          </div>
          {progress && (
            <progress
              max={progress.total}
              value={progress.completed}
              aria-label={`${progress.completed} of ${progress.total} steps complete`}
            />
          )}
        </div>
        <div class="notification-actions">
          <Slot />
        </div>
        <button class="notification-dismiss" aria-label={`Dismiss ${label.toLowerCase()}`} onClick$={props.dismiss$}>
          <Icon icon={X} />
        </button>
      </div>
    </section>
  );
});
