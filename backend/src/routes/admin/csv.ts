/** CSV helpers for the admin export (owner: WP-E). */

export type Cell = string | number | boolean | null | undefined;

const FORMULA_PREFIX = /^[=+\-@\t\r]/;

/** Spreadsheet formula injection guard: a cell that would be read as a formula gets a leading apostrophe. */
export function neutralizeCell(value: Cell): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  return FORMULA_PREFIX.test(text) ? `'${text}` : text;
}

function quote(text: string): string {
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Header names are fixed by us, so they are quoted but not neutralized. */
export function toCsv(columns: readonly string[], rows: ReadonlyArray<Record<string, Cell>>): string {
  const lines = [columns.map(quote).join(',')];
  for (const row of rows) {
    lines.push(columns.map((col) => quote(neutralizeCell(row[col]))).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}
