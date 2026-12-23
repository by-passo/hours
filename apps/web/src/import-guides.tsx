import { component$, useId, useSignal } from "@qwik.dev/core";
import { ArrowSquareOut, Icon, X } from "../../../packages/ui/icon.tsx";
import "./import-guides.css";

type Benefit = {
  art: "projects" | "invoices";
  title: string;
  summary: string;
};

export type GuideContent = {
  title: string;
  image: string;
  alt: string;
  steps: readonly { action: string; path: string; detail?: string; link?: boolean }[];
  outputs: readonly Benefit[];
  note: string;
  url: string;
  linkLabel: string;
  help: string;
};

function BenefitCard({ benefit }: { benefit: Benefit }) {
  return (
    <span class="import-benefit" data-art={benefit.art}>
      <strong>{benefit.title}</strong>
      <span>{benefit.summary}</span>
    </span>
  );
}

export const Guide = component$(({ platform, guide }: { platform: string; guide: GuideContent }) => {
  const title = useId();
  const dialog = useSignal<HTMLDialogElement>();
  return (
    <div class="import-guide">
      <button
        type="button"
        class="import-guide-link"
        aria-haspopup="dialog"
        onClick$={(_, button) => {
          // Safari doesn't focus clicked buttons. Give the dialog a return target.
          button.focus({ preventScroll: true });
          dialog.value?.showModal();
          dialog.value?.scrollTo(0, 0);
        }}
      >
        {guide.title}
      </button>
      <dialog
        class="import-guide-dialog"
        ref={dialog}
        aria-labelledby={title}
        closedBy="any"
        onClick$={(event, el) => {
          // The header and body cover the entire surface, leaving only the backdrop.
          if (!("closedBy" in HTMLDialogElement.prototype) && event.target === el) el.close();
        }}
      >
        <header>
          <h2 id={title}>{guide.title}</h2>
          <button type="button" aria-label="Close guide" onClick$={() => dialog.value?.close()}>
            <Icon icon={X} size={18} />
          </button>
        </header>
        <div class="import-guide-body">
          <div class="import-guide-instructions">
            <div>
              <h3>In {platform}</h3>
              <ol>
                {guide.steps.map((step, index) => (
                  <li key={index}>
                    {step.action}{" "}
                    {step.link ? (
                      <a class="import-guide-path" href={guide.url} target="_blank" rel="noopener noreferrer">
                        {step.path}
                      </a>
                    ) : (
                      <strong class="import-guide-path">{step.path}</strong>
                    )}
                    .{step.detail && ` ${step.detail}`}
                  </li>
                ))}
              </ol>
            </div>
            <figure>
              <img src={guide.image} alt={guide.alt} loading="lazy" />
              <figcaption>
                Screenshot: {platform}
                <a href={guide.help} target="_blank" rel="noopener noreferrer">
                  {platform} guide <Icon icon={ArrowSquareOut} size={14} />
                </a>
              </figcaption>
            </figure>
          </div>
          <p>{guide.note}</p>
          <h3 id={`${title}-outputs`}>What you’ll get</h3>
          <ul class="import-guide-outputs" aria-labelledby={`${title}-outputs`}>
            {guide.outputs.map((output) => (
              <li key={output.title}>
                <BenefitCard benefit={output} />
              </li>
            ))}
          </ul>
          <a class="import-guide-open" href={guide.url} target="_blank" rel="noopener noreferrer">
            {guide.linkLabel} <Icon icon={ArrowSquareOut} />
          </a>
        </div>
      </dialog>
    </div>
  );
});
