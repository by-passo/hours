import { component$ } from "@qwik.dev/core";
import { Globe } from "./icon.tsx";
import { describeZone, deviceZone, matchingZones, zoneOptions, type Zone } from "./time-zones.ts";
import { SearchPicker } from "./search-picker.tsx";

type Props = { zone: string; label?: string; change$: (id: string) => void };

export const TimeZonePicker = component$(({ zone, label = "Billing time zone", change$ }: Props) => {
  const device = deviceZone();
  const selected = describeZone(zone);
  let options: Zone[] = [];
  return (
    <div class="zone-field">
      <input name="zone" type="hidden" value={zone} />
      <SearchPicker
        label={label}
        list="Time zones"
        icon={Globe}
        placeholder="City, country or UTC offset"
        selected={{ ...selected, detail: selected.offset }}
        matches={(query) => {
          if (!query || !options.length) options = zoneOptions(zone, device);
          return matchingZones(options, query).map(({ id, label, offset }) => ({
            id,
            label,
            detail: offset,
            hint: id === device ? "On this device" : undefined
          }));
        }}
        change$={change$}
      />
    </div>
  );
});
