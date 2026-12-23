export class AccessExpired extends Error {}
export async function request<T>(endpoint: string, token?: string, body?: unknown): Promise<T> {
  const res = await fetch(endpoint, {
    method: body === undefined ? "GET" : "POST",
    redirect: "error",
    credentials: "omit",
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    body: JSON.stringify(body)
  });
  if (res.status === 401) throw new AccessExpired("Access expired or revoked.");
  const payload = await res.json().catch(() => null);
  if (!res.ok) throw new Error(payload?.error ?? `Request failed (HTTP ${res.status}).`);
  if (payload === null) throw new Error("The server did not return a valid response.");
  return payload;
}
