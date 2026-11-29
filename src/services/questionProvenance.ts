export const originalQuestionProvenance = { source: "NUEThub Original", license: "Owned by NUEThub" };

export function questionProvenance(fields: FormData) {
  const origin = fields.get("provenance");
  if (origin === "each-row") return undefined;
  if (origin === "original") return originalQuestionProvenance;
  const source = String(fields.get("source") ?? "").trim();
  const license = String(fields.get("license") ?? "").trim();
  if (!source || !license) throw new Error("Enter the external source and license in Advanced Settings.");
  if (source.toLowerCase() === originalQuestionProvenance.source.toLowerCase() ||
    license.toLowerCase() === originalQuestionProvenance.license.toLowerCase()) {
    throw new Error("Use NUEThub Original only for content created by NUEThub.");
  }
  return { source, license };
}
