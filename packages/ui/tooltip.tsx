import { component$, Fragment, Slot, useId, type PropsOf } from "@qwik.dev/core";
import "./tooltip.css";

type Props = Omit<PropsOf<"button">, "title"> & { tip: string | undefined };

// Opt in at the button, not by inspecting the document. Interest invokers
// handle pointer travel, keyboard focus, Escape and top-layer dismissal.
const supportsHints =
  typeof HTMLButtonElement !== "undefined" &&
  "interestForElement" in HTMLButtonElement.prototype &&
  CSS.supports("position-area: top");

export const Tooltip = component$(({ tip, ...button }: Props) => {
  const id = useId();
  const label = button["aria-label"] ?? tip;
  const trigger =
    supportsHints && tip ? { interestfor: id, "aria-describedby": label === tip ? undefined : id } : { title: tip };
  // Qwik RC6's popover types predate the non-interactive hint mode.
  const hint: Record<string, string> = { popover: "hint" };
  return (
    <Fragment key="tooltip">
      <button type="button" {...button} aria-label={label} {...trigger}>
        <Slot />
      </button>
      {supportsHints && tip && (
        <div id={id} class="ui-tooltip" role="tooltip" {...hint}>
          <Slot name="detail">{tip}</Slot>
        </div>
      )}
    </Fragment>
  );
});
