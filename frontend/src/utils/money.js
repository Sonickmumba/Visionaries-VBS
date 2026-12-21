// Presentation only. Never use these strings in calculations, form values or requests.
const kwacha = new Intl.NumberFormat("en-GB", {
  minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: true,
});
const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

export function money(value) {
  if (typeof value === "string") {
    value = value.trim();
    if (!decimal.test(value)) return "—";
  } else if (typeof value !== "number" && typeof value !== "bigint") return "—";
  if (typeof value !== "bigint" && !Number.isFinite(Number(value))) return "—";
  // Pass decimal strings directly to Intl so high precision inputs avoid a float conversion.
  const amount = kwacha.format(value);
  if (amount === "-0.00") return "K0.00";
  return amount.startsWith("-") ? "−K" + amount.slice(1) : "K" + amount;
}

export function exactMoney(value) {
  const raw = String(value ?? "").trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(raw)) return "—";
  const [whole, fraction] = raw.replace(/^-/, "").split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return (raw.startsWith("-") ? "−K" : "K") + grouped + (fraction ? "." + fraction : "");
}

export function isMoneyText(value) {
  return typeof value === "string" && /^−?K[\d,]+\.\d{2}$/.test(value);
}
