/**
 * Sent with every request Open Sell's UI makes. Its API refuses writes without it: a page on
 * another site can't add a custom header to a cross-site request without CORS permission,
 * which Open Sell never grants (see src/middleware.ts).
 */
export const REQUEST_HEADER = { "x-opensell-request": "1" } as const;

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", ...REQUEST_HEADER, ...init?.headers },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data as T;
}

export function money(minor: number | null | undefined, currency: string | null | undefined): string {
  if (minor == null) return "—";
  return new Intl.NumberFormat(undefined, { style: "currency", currency: (currency ?? "usd").toUpperCase() }).format(
    minor / 100,
  );
}

export function when(iso: string): string {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter((w) => /^[\p{L}\p{N}]/u.test(w)) // skip "&", "-" and the like: "Stride & Co." -> "SC"
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
}
