import { ArmoryError, boundedText } from "./forever-armory";

// Forever's game tables as wago.tools publishes them for each build (branch "wowf"): item displays
// (forever-appearance.ts) and talent trees (forever-talents.ts) come from them.
const TABLES = "https://wago.tools/db2";

/** Numeric columns of a wago.tools CSV table, picked by header name. Rows with a non-integer value are skipped. */
export function tableColumns(csv: string, columns: readonly string[]): number[][] {
  const [header = "", ...lines] = csv.split(/\r?\n/);
  const names = header.split(",");
  const indexes = columns.map(column => names.indexOf(column));
  if (indexes.some(index => index < 0)) throw new ArmoryError("invalid_data");
  const rows: number[][] = [];
  for (const line of lines) {
    const cells = line.split(",");
    const row = indexes.map(index => cells[index] ? Number(cells[index]) : Number.NaN);
    if (row.every(Number.isSafeInteger)) rows.push(row);
  }
  return rows;
}

/** Text columns of a wago.tools CSV table, picked by header name. Quoted fields may hold commas, quotes and line breaks. */
export function textColumns(csv: string, columns: readonly string[]): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false;
  for (let index = 0; index < csv.length; index++) {
    const char = csv[index];
    if (quoted) {
      if (char !== '"') field += char;
      else if (csv[index + 1] === '"') { field += '"'; index++; }
      else quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === ",") { row.push(field); field = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && csv[index + 1] === "\n") index++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += char;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const [header = [], ...lines] = rows;
  const indexes = columns.map(column => header.indexOf(column));
  if (indexes.some(index => index < 0)) throw new ArmoryError("invalid_data");
  return lines.filter(line => line.length >= header.length).map(line => indexes.map(index => line[index]));
}

export async function gameTable(name: string): Promise<string> {
  let response: Response;
  try { response = await fetch(`${TABLES}/${name}/csv?branch=wowf`, { signal: AbortSignal.timeout(60_000) }); }
  catch { throw new ArmoryError("unavailable"); }
  if (!response.ok) {
    await response.body?.cancel();
    throw new ArmoryError("upstream_error", response.status);
  }
  return boundedText(response, 20_000_000);
}
