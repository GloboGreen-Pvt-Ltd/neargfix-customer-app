// Remaining stock of a marketplace listing. `quantity` is the listed total and
// `soldQuantity` counts units sold or held by open orders; the server's
// `availableQuantity` is authoritative, older servers fall back to the difference.
// Returns null when the listing carries no stock info (the server still validates).

const num = (v) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);

export function availableOf(p) {
  if (!p) return null;
  const a = num(p.availableQuantity);
  if (a != null) return Math.max(0, a);
  const q = num(p.quantity);
  if (q == null) return null;
  return Math.max(0, q - (num(p.soldQuantity) || 0));
}
