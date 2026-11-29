import { expect, it } from "vitest";
import { parseMockSections, parseQuestionImport, questionImportColumns } from "../src/services/questionImport";
import { originalQuestionProvenance, questionProvenance } from "../src/services/questionProvenance";
import { parseWordImport, wordImportColumns } from "../src/services/supabase/vocabularyEditorial";

const subject = "10000000-0000-4000-8000-000000000001";
const asset = "20000000-0000-4000-8000-000000000001";
const option = "30000000-0000-4000-8000-000000000001";
const quote = (field: string) => '"' + field.replaceAll('"', '""') + '"';

it("preserves quoted CSV fields and decodes typed content for server validation", async () => {
  const raw = [
    "question-1", subject, "", "easy", JSON.stringify([{ type: "text", data: '"A", then "B"' }]),
    JSON.stringify([{ id: option, blocks: [{ type: "text", data: "A" }] }]), option,
    JSON.stringify([{ type: "text", data: "Explanation" }]), "Local\nfixture", "Synthetic", "true", "free",
  ];
  const file = new File([questionImportColumns.join(",") + "\r\n" + raw.map(quote).join(",")], "fixture.csv");
  const [record] = await parseQuestionImport(file);
  expect(record).toMatchObject({ question_ref: "question-1", draft: {
    subject_id: subject, topic_id: null, source: "Local\nfixture", rights_confirmed: true,
    prompt_blocks: [{ type: "text", data: '"A", then "B"' }],
  } });
});

it("assigns the internal pair only when Original is explicitly selected", () => {
  const form = new FormData();
  form.set("provenance", "original");
  expect(questionProvenance(form)).toEqual({ source: "NUEThub Original", license: "Owned by NUEThub" });
  form.set("provenance", "external");
  form.set("source", "Outside source");
  form.set("license", "Owned by NUEThub");
  expect(() => questionProvenance(form)).toThrow("only for content created by NUEThub");
  form.set("license", "Licensed by author");
  expect(questionProvenance(form)).toEqual({ source: "Outside source", license: "Licensed by author" });
});

it("applies batch metadata to Bank and Mock rows without confirming content rights", async () => {
  const rows = [{ question_ref: "a", draft: { source: "old", license: "old", rights_confirmed: false } }, null];
  const bank = new File([JSON.stringify(rows)], "fixture.json");
  const mock = new File([JSON.stringify({ sections: [{ code: "math", duration_seconds: 3600, rows }] })], "fixture.json");
  const batch = { source: "External publisher", license: "Written permission" };
  expect(await parseQuestionImport(bank, batch)).toMatchObject([{ draft: { ...batch, rights_confirmed: false } }, null]);
  expect(await parseMockSections(mock, [{ code: "math", duration: 3600 }], batch))
    .toMatchObject([{ rows: [{ draft: { ...batch, rights_confirmed: false } }, null] }]);
  expect(await parseQuestionImport(bank)).toMatchObject(rows);
  const columns = questionImportColumns.filter((column) => column !== "source" && column !== "license");
  const csv = new File([columns.join(",") + "\n" + columns.map((column) =>
    quote(column === "rights_confirmed" ? "false" : "")).join(",")], "fixture.csv");
  await expect(parseQuestionImport(csv)).rejects.toThrow("CSV columns");
  expect(await parseQuestionImport(csv, originalQuestionProvenance))
    .toMatchObject([{ draft: { ...originalQuestionProvenance, rights_confirmed: false } }]);
});

it("resolves only explicit uploaded-asset aliases in typed JSON blocks", async () => {
  const file = new File([JSON.stringify({ image_aliases: { diagram: asset }, rows: [
    { question_ref: "diagram", draft: { prompt_blocks: [{ type: "image", data: { assetId: "@diagram", alt: "Diagram" } }] } },
  ] })], "fixture.json");
  await expect(parseQuestionImport(file)).resolves.toMatchObject([
    { draft: { prompt_blocks: [{ data: { assetId: asset } }] } },
  ]);
  const untrusted = new File([JSON.stringify({ image_aliases: { diagram: "https://example.invalid/test.png" }, rows: [{}] })], "bad.json");
  await expect(parseQuestionImport(untrusted)).rejects.toThrow("uploaded asset IDs");
});

it("rejects malformed quoting, unsupported file types and oversized input", async () => {
  const malformed = new File([questionImportColumns.join(",") + '\n"open'], "bad.csv");
  await expect(parseQuestionImport(malformed)).rejects.toThrow("incomplete");
  await expect(parseQuestionImport(new File(["{}"], "fixture.txt"))).rejects.toThrow("CSV or JSON");
  await expect(parseQuestionImport(new File([new Uint8Array(10 * 1024 * 1024 + 1)], "large.json"))).rejects.toThrow("10 MiB");
});

it("decodes vocabulary CSV fields without changing quoted definitions or context options", async () => {
  const blocks = [{ type: "text", data: "A sample, with punctuation." }];
  const contexts = [{ prompt_blocks: blocks, options: [{ id: option, blocks }], key: option, explanation: blocks }];
  const fields = ["sample", 'A "quoted" definition', "Translation", JSON.stringify(blocks), "", "medium",
    "free", "Internal QA", "Synthetic", "true", JSON.stringify(contexts)];
  const file = new File([wordImportColumns.join(",") + "\r\n" + fields.map(quote).join(",")], "words.csv");
  await expect(parseWordImport(file)).resolves.toMatchObject([{
    term: "sample", definition: 'A "quoted" definition', topic_id: null, rights_confirmed: true, contexts,
  }]);
});
