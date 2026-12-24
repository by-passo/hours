export function setChecked(selected: Set<string>, keys: string[], checked: boolean) {
  const next = new Set(selected);
  for (const key of keys) {
    if (checked) next.add(key);
    else next.delete(key);
  }
  return next;
}
