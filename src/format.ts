// Dates and ids.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const p2 = (n: number) => String(n).padStart(2, "0");

/** "24 Dec 2026 · 09:12" in the phone's time zone. */
export function dateTime(ms: number): string {
  const d = new Date(ms);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()} · ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

/** File name for the gallery: GRAIN_20261224_091230.jpg */
export function fileName(ms: number): string {
  const d = new Date(ms);
  return `GRAIN_${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}.jpg`;
}

export function tzNow(): number {
  return -new Date().getTimezoneOffset();
}

export function newId(): string {
  const r = new Uint8Array(4);
  crypto.getRandomValues(r);
  return Date.now().toString(36) + Array.from(r, (b) => b.toString(16).padStart(2, "0")).join("");
}
