export function csvEscape(value) {
  if (value == null) return "";
  const raw = typeof value === "object" && !(value instanceof Date) ? JSON.stringify(value) : String(value);
  // Keep negative financial values numeric while escaping spreadsheet formulas.
  const text = /^\s*[=+@-]/.test(raw) && !/^-?\d+(\.\d+)?$/.test(raw) ? "'" + raw : raw;
  return '"' + text.replaceAll('"', '""') + '"';
}
