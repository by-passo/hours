// Date-only arithmetic. A calendar day in the issuer's zone need not be 24 hours.
export function shift(day: string, days: number) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function weekOf(day: string) {
  const monday = shift(day, -((new Date(day).getUTCDay() + 6) % 7));
  return { from: monday, through: shift(monday, 6) };
}

export function recentWeeks(at: number, timeZone: string) {
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone });
  const monday = weekOf(date.format(at * 1000)).from;
  const weeks = Array.from({ length: 5 }, (_, index) => shift(monday, (index - 4) * 7));
  // Find the first second of each local Monday independently. This also
  // handles a midnight that was skipped or repeated by an offset change.
  const boundaries = weeks.map((day) => {
    const utc = Date.parse(day) / 1000;
    let low = utc - 86400;
    let high = utc + 86400;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (date.format(mid * 1000) < day) low = mid + 1;
      else high = mid;
    }
    return low;
  });
  return { weeks, boundaries: [...boundaries, at] };
}
