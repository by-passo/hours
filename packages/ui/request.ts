export class AccessExpired extends Error {}

function send(endpoint: string, token?: string, body?: unknown) {
  return fetch(endpoint, {
    method: body === undefined ? "GET" : "POST",
    redirect: "error",
    credentials: "omit",
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    body: JSON.stringify(body)
  });
}

async function decode<T>(res: Response): Promise<T> {
  if (res.status === 401) throw new AccessExpired("Access expired or revoked.");
  const payload = await res.json().catch(() => null);
  if (!res.ok) throw new Error(payload?.error ?? `Request failed (HTTP ${res.status}).`);
  if (payload === null) throw new Error("The server did not return a valid response.");
  return payload;
}

export async function request<T>(endpoint: string, token?: string, body?: unknown): Promise<T> {
  return decode<T>(await send(endpoint, token, body));
}

// Only empty snapshot reads are safe to repeat. A failed command response
// can arrive after an invoice or payment has already been committed.
export async function readSnapshot<T>(endpoint: "/api/portal" | "/api/member", token?: string): Promise<T> {
  const response = await send(endpoint, token, {});
  if (response.status !== 503) return decode<T>(response);
  await response.body?.cancel();
  await new Promise((resolve) => setTimeout(resolve, 750 + Math.random() * 500));
  return request<T>(endpoint, token, {});
}
