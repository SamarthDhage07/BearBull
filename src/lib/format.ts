export function formatINR(value: number | string | null | undefined): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return "₹0.00";
  return (
    "₹" +
    n.toLocaleString("en-IN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}

export function formatPct(value: number | string | null | undefined): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return "0.00%";
  return `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`;
}

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const d =
    value instanceof Date
      ? value
      : new Date(
          String(value).includes("T") || String(value).endsWith("Z")
            ? String(value)
            : `${String(value).replace(" ", "T")}Z`
        );
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString();
}
