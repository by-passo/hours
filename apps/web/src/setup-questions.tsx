import { component$, type Signal } from "@qwik.dev/core";
import type { OnboardingContext } from "../../../packages/contracts/onboarding.ts";
import { ArrowRight, Icon } from "../../../packages/ui/icon.tsx";
import { AnalyticsPreference } from "./analytics-preference.tsx";

type Choice = { id: string; label: string; detail?: string };
const sizes: Choice[] = [
  { id: "solo", label: "Just me" },
  { id: "2-9", label: "2–9" },
  { id: "10-24", label: "10–24" },
  { id: "25-49", label: "25–49" },
  { id: "50-99", label: "50–99" },
  { id: "100+", label: "100+" }
];
const industries: Choice[] = [
  { id: "architecture", label: "Architecture" },
  { id: "construction", label: "Construction" },
  { id: "consulting", label: "Consulting" },
  { id: "design", label: "Design" },
  { id: "education", label: "Education" },
  { id: "finance", label: "Finance & accounting" },
  { id: "healthcare", label: "Healthcare" },
  { id: "it", label: "IT" },
  { id: "legal", label: "Legal" },
  { id: "marketing", label: "Marketing" },
  { id: "nonprofit", label: "Nonprofit" },
  { id: "software", label: "Software development" },
  { id: "other", label: "Other" }
];
const sources: Choice[] = [
  { id: "social", label: "Social media" },
  { id: "colleague", label: "A colleague or peer" },
  { id: "ai", label: "An AI assistant" },
  { id: "search", label: "Search" },
  { id: "other", label: "Other" }
];
const goals: Choice[] = [
  { id: "tracking", label: "Track my time", detail: "See where your hours go." },
  { id: "invoicing", label: "Invoice clients", detail: "Turn billable time into reviewed invoices." },
  { id: "projects", label: "Understand projects", detail: "Review hours and budgets." },
  { id: "importing", label: "Bring existing work", detail: "Review and import your Clockify history." }
];

export function contextLabels(context: OnboardingContext) {
  const label = (options: Choice[], id?: string) => options.find((option) => option.id === id)?.label;
  return {
    teamSize: label(sizes, context.teamSize),
    industry: label(industries, context.industry),
    discovery: label(sources, context.discovery),
    goal: label(goals, context.goal)
  };
}

function Options({
  name,
  label,
  choices,
  selected,
  change$,
  cards
}: {
  name: string;
  label: string;
  choices: Choice[];
  selected?: string;
  change$: (value: string) => void;
  cards?: boolean;
}) {
  return (
    <fieldset class="setup-question-group">
      <legend>
        {label} <small>Optional</small>
      </legend>
      <div class={cards ? "setup-options setup-goals" : "setup-options"}>
        {choices.map((choice) => (
          <label class="setup-option" key={choice.id}>
            <input type="radio" name={name} checked={selected === choice.id} onChange$={() => change$(choice.id)} />
            <span>
              <strong>{choice.label}</strong>
              {choice.detail && <small>{choice.detail}</small>}
            </span>
          </label>
        ))}
      </div>
      {selected && (
        <button type="button" class="quiet" aria-label={`Clear ${label}`} onClick$={() => change$("")}>
          Clear selection
        </button>
      )}
    </fieldset>
  );
}

export const AboutQuestions = component$(
  ({ context, next$ }: { context: Signal<OnboardingContext>; next$: () => void }) => (
    <section class="stack setup-questions">
      <div>
        <h1 tabIndex={-1}>Tell us about your work</h1>
        <p>These optional details are saved with your workspace and don’t select a plan. You can change them later.</p>
      </div>
      <Options
        name="teamSize"
        label="How many people are in your organization?"
        choices={sizes}
        selected={context.value.teamSize}
        change$={(value) =>
          (context.value = {
            ...context.value,
            teamSize: (value || undefined) as OnboardingContext["teamSize"]
          })
        }
      />
      <small>Each workspace currently has one owner; team features aren’t available yet.</small>
      <Options
        name="industry"
        label="Which industry best describes your work?"
        choices={industries}
        selected={context.value.industry}
        change$={(value) =>
          (context.value = {
            ...context.value,
            industry: (value || undefined) as OnboardingContext["industry"]
          })
        }
      />
      <div class="setup-actions">
        <button class="primary" onClick$={next$}>
          Continue <Icon icon={ArrowRight} />
        </button>
        <button class="quiet" onClick$={next$}>
          Skip these questions
        </button>
      </div>
    </section>
  )
);

export const IntentQuestions = component$(
  ({ context, account, next$ }: { context: Signal<OnboardingContext>; account: string; next$: () => void }) => (
    <section class="stack setup-questions">
      <div>
        <h1 tabIndex={-1}>What would you like to do first?</h1>
        <p>Choose a starting point. You can use the other features at any time.</p>
      </div>
      <Options
        name="goal"
        label="Your starting goal"
        choices={goals}
        cards
        selected={context.value.goal}
        change$={(value) =>
          (context.value = { ...context.value, goal: (value || undefined) as OnboardingContext["goal"] })
        }
      />
      <Options
        name="discovery"
        label="How did you hear about Passo Hours?"
        choices={sources}
        selected={context.value.discovery}
        change$={(value) =>
          (context.value = {
            ...context.value,
            discovery: (value || undefined) as OnboardingContext["discovery"]
          })
        }
      />
      <AnalyticsPreference account={account} />
      <div class="setup-actions">
        <button class="primary" onClick$={next$}>
          Continue <Icon icon={ArrowRight} />
        </button>
        <button class="quiet" onClick$={next$}>
          Skip these questions
        </button>
      </div>
    </section>
  )
);
