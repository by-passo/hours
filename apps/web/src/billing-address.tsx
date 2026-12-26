import { component$, useId, useSignal, useTask$ } from "@qwik.dev/core";
import { formatBillingAddress, parseLegacyAddress, type BillingAddress } from "../../../packages/contracts/address.ts";
import type { Client } from "../../../packages/contracts/index.ts";
import { field } from "../../../packages/ui/common.tsx";
import { SearchPicker } from "../../../packages/ui/search-picker.tsx";
import { Select } from "../../../packages/ui/select.tsx";
import { countryChoice, matchingCountries } from "./countries.ts";
import { lookupPostal, postalProvider, postalService, type PostalMatch } from "./postal-lookup.ts";

const empty: BillingAddress = { street: "", unit: "", district: "", city: "", region: "", postalCode: "" };

type AddressSource = Pick<Client, "billingAddress" | "address" | "country">;

export function readAddress(data: FormData) {
  const country = field(data, "country").trim() || undefined;
  const billingAddress: BillingAddress | undefined =
    field(data, "addressMode") === "structured"
      ? {
          street: field(data, "street"),
          unit: field(data, "unit"),
          district: field(data, "district"),
          city: field(data, "city"),
          region: field(data, "region"),
          postalCode: field(data, "postalCode")
        }
      : undefined;
  const address = billingAddress ? formatBillingAddress(billingAddress, country) : field(data, "address").trim();
  return { address, billingAddress, country };
}

type AddressProps = { client?: AddressSource; disabled: boolean; defaultCountry?: string };
export const BillingAddressFields = component$(({ client, disabled, defaultCountry }: AddressProps) => {
  const id = useId();
  const parsed =
    !client?.billingAddress && client?.address ? parseLegacyAddress(client.address, client.country) : undefined;
  const initial = client?.billingAddress ?? parsed?.address ?? empty;
  const country = useSignal(client?.country ?? parsed?.country ?? defaultCountry ?? "");
  const structured = useSignal(!client?.address || !!client.billingAddress || !!parsed);
  const section = useSignal<HTMLFieldSetElement>();
  const pending = useSignal<AbortController>();
  const scheduled = useSignal<number>();
  const lookupEnabled = useSignal(true);
  const lastLookup = useSignal("");
  const status = useSignal("");
  const choices = useSignal<PostalMatch[]>([]);
  const selected = countryChoice(country.value);
  const provider = postalService(selected.id);
  useTask$(({ cleanup }) =>
    cleanup(() => {
      if (scheduled.value !== undefined) window.clearTimeout(scheduled.value);
      pending.value?.abort();
    })
  );

  function clearLookup() {
    if (scheduled.value !== undefined) window.clearTimeout(scheduled.value);
    scheduled.value = undefined;
    pending.value?.abort();
    pending.value = undefined;
    lastLookup.value = "";
    choices.value = [];
    status.value = "";
  }

  function applySuggestion(match: PostalMatch) {
    let preserved = false;
    for (const name of ["street", "district", "city", "region"] as const) {
      const value = match[name];
      const input = section.value?.querySelector<HTMLInputElement>(`[name="${name}"]`);
      if (!value || !input) continue;
      if (!input.value.trim()) input.value = value;
      else if (input.value.trim().toLocaleLowerCase() !== value.toLocaleLowerCase()) preserved = true;
    }
    status.value = preserved
      ? `Found ${match.city}, ${match.region}. Existing fields weren’t changed; check the address.`
      : `Suggested ${match.city}, ${match.region}. Check the address before saving.`;
  }

  async function lookup(code: string) {
    const currentCountry = countryChoice(country.value).id;
    if (section.value?.disabled || !lookupEnabled.value || !code.trim() || !["US", "BR"].includes(currentCountry))
      return;
    const key = `${currentCountry}:${code.trim()}`;
    if (lastLookup.value === key) return;
    clearLookup();
    if (!postalProvider(currentCountry, code)) {
      status.value =
        currentCountry === "US"
          ? "Enter a five-digit ZIP or ZIP+4 for a lookup, or fill the address manually."
          : "Enter an eight-digit CEP for a lookup, or fill the address manually.";
      return;
    }
    lastLookup.value = key;
    const controller = new AbortController();
    pending.value = controller;
    status.value = "Looking up postal code…";
    try {
      const matches = await lookupPostal(currentCountry, code, fetch, controller.signal);
      if (controller.signal.aborted) return;
      if (!matches.length) status.value = "No match found. Enter the address manually.";
      else if (matches.length === 1) applySuggestion(matches[0]);
      else {
        choices.value = matches;
        status.value = "This postal code matches more than one place. Choose the city.";
      }
    } catch {
      if (!controller.signal.aborted) {
        lastLookup.value = "";
        status.value = "Couldn’t look up this code. Enter the address manually.";
      }
    } finally {
      if (pending.value === controller) pending.value = undefined;
    }
  }

  return (
    <fieldset class="client-address-fields" ref={section} disabled={disabled}>
      <legend>Billing address</legend>
      <div class="client-address-grid">
        <div class="client-country">
          <input type="hidden" name="country" value={country.value} />
          <SearchPicker
            label="Country"
            list="Countries"
            placeholder="Search countries"
            selected={selected}
            matches={(query) => {
              const matches = matchingCountries(query);
              return !query.trim() ? [{ id: "", label: "Not set" }, ...matches] : matches;
            }}
            change$={(id) => {
              clearLookup();
              country.value = id ? countryChoice(id).label : "";
            }}
          />
        </div>
        <div hidden={!structured.value} class="postal-field">
          <label>
            ZIP / postal code
            <input
              name="postalCode"
              maxLength={30}
              autoComplete="postal-code"
              aria-describedby={provider ? `${id}-postal-privacy` : undefined}
              value={initial.postalCode}
              disabled={!structured.value}
              onInput$={clearLookup}
              onBlur$={(_, el) => {
                const code = el.value;
                // Allow a click on the opt-out checkbox to cancel before the
                // blur sends anything to the external service.
                scheduled.value = window.setTimeout(() => {
                  scheduled.value = undefined;
                  void lookup(code);
                }, 150);
              }}
            />
          </label>
          {provider && (
            <>
              <label class="row postal-lookup-toggle">
                <input
                  type="checkbox"
                  checked={lookupEnabled.value}
                  onChange$={(_, el) => {
                    lookupEnabled.value = el.checked;
                    if (!el.checked) clearLookup();
                  }}
                />
                Suggest an address from this code
              </label>
              <small id={`${id}-postal-privacy`}>
                When enabled, leaving this field shares the code and your IP with{" "}
                <a href={provider.website} target="_blank" rel="noopener noreferrer">
                  {provider.name}
                </a>
                . Your street isn’t sent.
                {provider.name === "Zippopotam.us" && (
                  <>
                    {" "}
                    Data by{" "}
                    <a href="https://www.geonames.org/" target="_blank" rel="noopener noreferrer">
                      GeoNames
                    </a>
                    .
                  </>
                )}
              </small>
            </>
          )}
        </div>
      </div>
      <input type="hidden" name="addressMode" value={structured.value ? "structured" : "legacy"} />
      <div hidden={!structured.value} class="client-address-grid">
        <label class="address-street">
          Street address
          <input
            name="street"
            maxLength={160}
            autoComplete="address-line1"
            placeholder="Street and number"
            value={initial.street}
            disabled={!structured.value}
          />
        </label>
        <label>
          Apartment, suite, etc.
          <input
            name="unit"
            maxLength={160}
            autoComplete="address-line2"
            value={initial.unit}
            disabled={!structured.value}
          />
        </label>
        <label>
          District / neighborhood
          <input name="district" maxLength={160} value={initial.district} disabled={!structured.value} />
        </label>
        <label>
          City
          <input
            name="city"
            maxLength={160}
            autoComplete="address-level2"
            value={initial.city}
            disabled={!structured.value}
          />
        </label>
        <label>
          State / province / region
          <input
            name="region"
            maxLength={160}
            autoComplete="address-level1"
            value={initial.region}
            disabled={!structured.value}
          />
        </label>
      </div>
      {status.value && <small role="status">{status.value}</small>}
      {!!choices.value.length && (
        <Select
          label="Choose a city"
          showLabel
          value=""
          options={[
            { id: "", label: "Choose a city" },
            ...choices.value.map((item, index) => ({
              id: String(index + 1),
              label: `${item.city}, ${item.region}`
            }))
          ]}
          change$={(id) => {
            const match = choices.value[Number(id) - 1];
            if (match) applySuggestion(match);
            choices.value = [];
          }}
        />
      )}
      {client?.address && !client.billingAddress && !parsed && (
        <>
          <div hidden={structured.value} class="legacy-address">
            <label>
              Existing billing address
              <textarea name="address" rows={3} maxLength={500} value={client.address} disabled={structured.value} />
            </label>
            <small>Your saved address is kept as written until you choose to replace it.</small>
            <button type="button" onClick$={() => (structured.value = true)}>
              Organize into fields
            </button>
          </div>
          {structured.value && (
            <div class="legacy-address">
              <details>
                <summary>View previous address</summary>
                <p>{client.address}</p>
              </details>
              <button
                type="button"
                onClick$={() => {
                  clearLookup();
                  structured.value = false;
                }}
              >
                Keep existing address instead
              </button>
            </div>
          )}
        </>
      )}
    </fieldset>
  );
});
