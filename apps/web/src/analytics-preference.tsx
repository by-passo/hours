import { component$, useId, useSignal } from "@qwik.dev/core";
import { analyticsAvailable, analyticsConsent, analyticsProvider, setAnalyticsConsent } from "./analytics.ts";
import "./analytics-preference.css";

export const AnalyticsPreference = component$(
  ({ account, showUnavailable = false }: { account: string; showUnavailable?: boolean }) => {
    const enabled = useSignal(analyticsConsent(account));
    const error = useSignal("");
    const id = useId();
    const provider = analyticsProvider();
    if (!analyticsAvailable())
      return showUnavailable ? <small>Usage analytics isn’t configured for this installation.</small> : null;
    return (
      <div class="analytics-preference">
        <label class="row">
          <input
            type="checkbox"
            checked={enabled.value}
            aria-describedby={`${id}-analytics`}
            onChange$={(_, el) => {
              if (setAnalyticsConsent(account, el.checked)) {
                enabled.value = el.checked;
                error.value = "";
              } else {
                el.checked = enabled.value;
                error.value = "Couldn’t save this preference in your browser.";
              }
            }}
          />
          Share basic usage analytics
        </label>
        <small id={`${id}-analytics`}>
          Umami at{" "}
          <a href={provider} target="_blank" rel="noopener noreferrer">
            {provider}
          </a>{" "}
          receives feature-use events and selected onboarding categories, not names, descriptions, amounts or private
          URLs. It also receives your IP address and browser details. You can change this in Profile; browser privacy
          signals are respected.
        </small>
        {error.value && <small role="alert">{error.value}</small>}
      </div>
    );
  }
);
