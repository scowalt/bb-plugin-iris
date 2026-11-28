// Parses a loaded file by its extension: JSON, JSON Lines, CSV and TSV become
// data; everything else (logs, XML reports, lcov, tsc output) stays text.

export type Parsed = { ok: true; value: unknown } | { ok: false; error: string };

export function parseDataFile(path: string, text: string): Parsed {
  const body = text.startsWith("﻿") ? text.slice(1) : text;
  const ext = /\.([^./\\]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";
  try {
    switch (ext) {
      case "json":
      case "sarif":
        return { ok: true, value: JSON.parse(body) };
      case "jsonl":
      case "ndjson":
        return { ok: true, value: body.split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)) };
      case "csv":
        return { ok: true, value: delimited(body, ",") };
      case "tsv":
        return { ok: true, value: delimited(body, "\t") };
      default: {
        const t = body.trim();
        if ((t.startsWith("{") && t.endsWith("}")) || (t.startsWith("[") && t.endsWith("]"))) {
          try {
            return { ok: true, value: JSON.parse(t) };
          } catch {
            // Not JSON after all: text.
          }
        }
        return { ok: true, value: body };
      }
    }
  } catch (cause) {
    return { ok: false, error: `${path} is not valid ${ext.toUpperCase()}: ${cause instanceof Error ? cause.message : String(cause)}` };
  }
}

/** RFC 4180 CSV with quoted fields; numbers and booleans become values. */
export function delimited(text: string, sep: string): Record<string, unknown>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  // A field is built from whole slices of the text: `run` marks where the current plain run began.
  let field = "";
  let run = 0;
  let quoted = false;
  const sepCode = sep.charCodeAt(0);
  const n = text.length;
  for (let i = 0; i < n; i++) {
    if (quoted) {
      // Jump to the next quote: everything before it belongs to the field.
      const q = text.indexOf('"', i);
      if (q < 0) {
        i = n;
        break;
      }
      field += text.slice(run, q);
      if (text.charCodeAt(q + 1) === 34) {
        field += '"';
        i = q + 1;
      } else {
        quoted = false;
        i = q;
      }
      run = i + 1;
      continue;
    }
    const c = text.charCodeAt(i);
    if (c === 34) {
      field += text.slice(run, i);
      quoted = true;
      run = i + 1;
    } else if (c === sepCode) {
      row.push(field + text.slice(run, i));
      field = "";
      run = i + 1;
    } else if (c === 10 || c === 13) {
      row.push(field + text.slice(run, i));
      if (c === 13 && text.charCodeAt(i + 1) === 10) i++;
      rows.push(row);
      row = [];
      field = "";
      run = i + 1;
    }
  }
  field += text.slice(run);
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  const [header, ...rest] = rows.filter((r) => r.some((x) => x.trim() !== ""));
  if (!header) return [];
  // Header names are trimmed once, not once per row.
  const keys = header.map((h) => h.trim());
  if (keys.includes("__proto__")) return rest.map((r) => Object.fromEntries(keys.map((h, k) => [h, cell(r[k] ?? "")])));
  return rest.map((r) => {
    const o: Record<string, unknown> = {};
    for (let k = 0; k < keys.length; k++) o[keys[k]] = cell(r[k] ?? "");
    return o;
  });
}

function cell(v: string): unknown {
  const t = v.trim();
  if (t === "") return null;
  if (/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(t)) return Number(t);
  if (t === "true" || t === "false") return t === "true";
  return v;
}
