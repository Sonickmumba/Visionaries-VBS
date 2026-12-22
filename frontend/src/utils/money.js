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

// Gate display of derived values without changing the amounts used by business logic.
export function hasAmount(value) {
  if (typeof value === "bigint") return true;
  if (typeof value === "number") return Number.isFinite(value);
  return typeof value === "string" && decimal.test(value.trim()) && Number.isFinite(Number(value));
}

export function displayAmount(result, ...inputs) {
  return inputs.every(hasAmount) ? result : null;
}

// Only for presenting two existing decimal components in a single report cell.
// Align decimal places before combining so exports never contain float artefacts.
export function combinedDisplayAmount(left, right, subtract = false) {
  if (!hasAmount(left) || !hasAmount(right)) return null;
  const parts = [left, right].map(value => String(value).trim().split("."));
  if (parts.some(([whole, fraction = ""]) => !/^[+-]?\d*$/.test(whole) || !/^\d*$/.test(fraction))) {
    return Number(left) + (subtract ? -Number(right) : Number(right));
  }
  const scale = Math.max(...parts.map(([, fraction = ""]) => fraction.length));
  const [a, b] = parts.map(([whole, fraction = ""]) => BigInt(whole + fraction.padEnd(scale, "0")));
  const sum = subtract ? a - b : a + b;
  if (!scale) return String(sum);
  const digits = String(sum < 0n ? -sum : sum).padStart(scale + 1, "0");
  return (sum < 0n ? "-" : "") + digits.slice(0, -scale) + "." + digits.slice(-scale);
}
