/**
 * Escapes a single CSV cell value to prevent spreadsheet formula injection
 * and preserve RFC 4180 quoting.
 *
 * Any text starting with '=', '+', '-', '@' (even after leading whitespace),
 * or a tab/carriage return is prefixed with a single quote so spreadsheet
 * apps treat it as literal text rather than an executable formula.
 */
export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const needsFormulaGuard =
    /^[=+\-@\t\r]/.test(raw) || /^\s+[=+\-@]/.test(raw);
  const safe = needsFormulaGuard ? `'${raw}` : raw;

  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/**
 * Serializes header and row arrays into a safe CSV string and triggers a download.
 */
export function downloadSafeCsv(
  filename: string,
  headers: unknown[],
  rows: unknown[][]
): void {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  const blob = new Blob([lines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
