/**
 * CSV for downloads. Cells that start with a character a spreadsheet treats as a formula
 * (= + - @ tab, carriage return) get a leading apostrophe, so text a customer or a bot supplied
 * can never run when someone opens the file. Numbers are written as given.
 */
export function csvCell(value) {
  if (value == null) return '';
  if (value instanceof Date) return value.toISOString();
  let s = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** @param {string[]} header @param {unknown[][]} rows */
export function toCsv(header, rows) {
  return [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
