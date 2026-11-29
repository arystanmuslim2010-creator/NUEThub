import type { Json } from "./supabase/database";
import { contentFields, uuid } from "./supabase/content";
import type { originalQuestionProvenance } from "./questionProvenance";

const maxRows = 500;
const maxSize = 10 * 1024 * 1024;
export const questionImportColumns = [
  "question_ref", "subject_id", "topic_id", "difficulty", "prompt_blocks", "option_blocks",
  "correct_option_id", "explanation_blocks", "source", "license", "rights_confirmed", "access_tier",
] as const;
const richColumns = new Set<string>(["prompt_blocks", "option_blocks", "explanation_blocks", "rights_confirmed"]);

export function csvRows(text: string, maxColumns: number = questionImportColumns.length) {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let state: "plain" | "quoted" | "closed" = "plain";
  function pushField() {
    row.push(field);
    if (row.length > maxColumns) throw new Error("The CSV has too many columns.");
    field = "";
    state = "plain";
  }
  function pushRow() {
    pushField();
    if (row.length !== 1 || row[0] !== "") rows.push(row);
    if (rows.length > maxRows + 1) throw new Error("Import up to 500 rows at a time.");
    row = [];
  }
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (state === "quoted") {
      if (char !== '"') field += char;
      else if (text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else state = "closed";
      continue;
    }
    if (char === ",") pushField();
    else if (char === "\n" || char === "\r") {
      pushRow();
      if (char === "\r" && text[index + 1] === "\n") index += 1;
    } else if (state === "closed" || (char === '"' && field.length > 0)) {
      throw new Error("A CSV field has invalid quoting.");
    } else if (char === '"') state = "quoted";
    else field += char;
  }
  if (state === "quoted") throw new Error("A quoted CSV field is incomplete.");
  if (field.length || row.length || state === "closed") pushRow();
  return rows;
}

type ImportProvenance = typeof originalQuestionProvenance;

function parseCsvData(header: string[], rows: string[][], provenance?: ImportProvenance): Json[] {
  const required = provenance ? questionImportColumns.filter((key) => key !== "source" && key !== "license") : questionImportColumns;
  if (!header || new Set(header).size !== header.length || header.some((key) => !questionImportColumns.some((column) => column === key)) ||
    required.some((key) => !header.includes(key))) {
    throw new Error("Use the question import CSV columns shown in the template.");
  }
  return rows.map((row) => {
    if (row.length !== header.length) return null;
    const columns = Object.fromEntries(header.map((key, index) => [key, row[index]]));
    const { question_ref, ...rest } = columns;
    const draft: Record<string, Json> = rest;
    for (const key of Object.keys(rest)) {
      if (key === "topic_id" && !rest[key]) draft[key] = null;
      if (richColumns.has(key)) {
        try { draft[key] = JSON.parse(rest[key]); }
        catch { draft[key] = null; }
      }
    }
    return { question_ref, draft };
  });
}

function resolveImageAliases(rows: Json[], aliases: Record<string, Json>) {
  for (const [name, value] of Object.entries(aliases)) {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(name) || typeof value !== "string" || !uuid.test(value)) {
      throw new Error("Image aliases must refer to uploaded asset IDs.");
    }
  }
  function resolve(blocks: Json): Json {
    if (!Array.isArray(blocks)) return blocks;
    return blocks.map((entry) => {
      const block = contentFields(entry);
      const values = contentFields(block.data);
      if (block.type !== "image" || typeof values.assetId !== "string" || !values.assetId.startsWith("@")) return entry;
      const alias = values.assetId.slice(1);
      return Object.hasOwn(aliases, alias) ? { ...block, data: { ...values, assetId: aliases[alias] } } : entry;
    });
  }
  return rows.map((row) => {
    const entry = contentFields(row);
    const draft = contentFields(entry.draft);
    if (typeof entry.draft !== "object" || entry.draft === null || Array.isArray(entry.draft)) return row;
    const options = draft.option_blocks;
    return { ...entry, draft: { ...draft,
      prompt_blocks: resolve(draft.prompt_blocks), explanation_blocks: resolve(draft.explanation_blocks),
      option_blocks: Array.isArray(options) ? options.map((option) => {
        const choice = contentFields(option);
        return Array.isArray(choice.blocks) ? { ...choice, blocks: resolve(choice.blocks) } : option;
      }) : options,
    } };
  });
}

function withProvenance(rows: Json[], provenance?: ImportProvenance): Json[] {
  if (!provenance) return rows;
  return rows.map((value) => {
    const row = contentFields(value);
    if (!row.draft || typeof row.draft !== "object" || Array.isArray(row.draft)) return value;
    return { ...row, draft: { ...row.draft, ...provenance } };
  });
}

export async function parseQuestionImport(file: File, provenance?: ImportProvenance): Promise<Json[]> {
  if (file.size === 0 || file.size > maxSize) throw new Error("Choose a CSV or JSON file up to 10 MiB.");
  const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
  let rows: Json[];
  if (file.name.toLowerCase().endsWith(".csv")) {
    const [header, ...values] = csvRows(text);
    rows = parseCsvData(header, values, provenance);
  }
  else if (file.name.toLowerCase().endsWith(".json")) {
    let payload: Json;
    try { payload = JSON.parse(text); }
    catch { throw new Error("The JSON file is invalid."); }
    if (Array.isArray(payload)) rows = payload;
    else {
      const { rows: entries, image_aliases } = contentFields(payload);
      if (!Array.isArray(entries) || entries.length > maxRows || image_aliases === null ||
        (image_aliases !== undefined && (typeof image_aliases !== "object" || Array.isArray(image_aliases)))) {
        throw new Error("Provide a JSON rows array and optional image aliases.");
      }
      rows = image_aliases ? resolveImageAliases(entries, contentFields(image_aliases)) : entries;
    }
  } else throw new Error("Choose a CSV or JSON file.");
  if (rows.length < 1 || rows.length > maxRows) throw new Error("Import one to 500 questions at a time.");
  return withProvenance(rows, provenance);
}

type MockSection = { code: "math" | "ctps"; duration: number };
export async function parseMockSections(file: File, sections: MockSection[], provenance?: ImportProvenance) {
  if (file.size === 0 || file.size > maxSize) throw new Error("Choose a CSV or JSON file up to 10 MiB.");
  const text = new TextDecoder("utf-8",{ fatal: true }).decode(await file.arrayBuffer());
  if (file.name.toLowerCase().endsWith(".csv")) {
    const [header,...values] = csvRows(text,questionImportColumns.length + 1);
    const code = header?.indexOf("section_code") ?? -1;
    if (code < 0 || header.lastIndexOf("section_code") !== code) throw new Error("Add a section_code column to the question CSV.");
    const groups: Record<string,string[][]> = Object.fromEntries(sections.map((section) => [section.code,[]]));
    for (const row of values) {
      if (!Object.hasOwn(groups,row[code])) throw new Error("A CSV row has an unsupported section code.");
      groups[row[code]].push(row.filter((_,index) => index !== code));
    }
    return sections.map((section) => ({ code: section.code,duration_seconds: section.duration,
      rows: withProvenance(parseCsvData(header.filter((_,index) => index !== code),groups[section.code],provenance),provenance) }));
  }
  if (!file.name.toLowerCase().endsWith(".json")) throw new Error("Choose a CSV or JSON file.");
  let payload: Record<string,Json>;
  try { payload = contentFields(JSON.parse(text)); }
  catch { throw new Error("The JSON file is invalid."); }
  if (!Array.isArray(payload.sections) || payload.sections.length !== sections.length) {
    throw new Error("Provide each section in the published format order.");
  }
  if (payload.image_aliases !== undefined &&
    (typeof payload.image_aliases !== "object" || payload.image_aliases === null || Array.isArray(payload.image_aliases))) {
    throw new Error("Image aliases must map names to uploaded asset IDs.");
  }
  return payload.sections.map((value) => {
    const entry = contentFields(value);
    if (typeof entry.code !== "string" || typeof entry.duration_seconds !== "number" || !Array.isArray(entry.rows)) {
      throw new Error("Each section needs its code, duration_seconds and ordered rows.");
    }
    return { code: entry.code,duration_seconds: entry.duration_seconds,
      rows: withProvenance(resolveImageAliases(entry.rows,contentFields(payload.image_aliases)),provenance) };
  });
}
