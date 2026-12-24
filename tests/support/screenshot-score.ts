import type { AnalysisOutput } from "../../src/contracts/analysis";

/** Labels written from the image alone, before any model output is seen. */
export type LabelledCase = {
  id: string;
  file: string;
  sha256: string;
  reason: string;
  categories: string[];
  /** Any one list matches when every text in it appears in the field. */
  fields: Record<string, string[][]>;
  /** Fields the image does not answer. Any value counts as invented. */
  empty: string[];
  /** Texts that show the field was filled from the wrong part of the image. */
  reject?: Record<string, string[]>;
  /** Words the owner would search for. Each must appear somewhere on the card. */
  find: string[];
};

const normalize = (value: string) => value.normalize("NFKC").toLowerCase().replaceAll("臺", "台").replace(/[^\p{L}\p{N}]/gu, "");

export function scoreCase(label: LabelledCase, output: AnalysisOutput) {
  const values = output.extraction.fields as Record<string, string | null | undefined>;
  const text = (key: string) => normalize(values[key] ?? "");
  const wrongPart = Object.entries(label.reject ?? {})
    .filter(([key, texts]) => texts.some((value) => text(key).includes(normalize(value)))).map(([key]) => key);
  const card = normalize([output.title, output.summary, ...Object.values(values)].filter(Boolean).join(" "));
  return {
    category: output.extraction.category,
    categoryCorrect: label.categories.includes(output.extraction.category),
    fields: Object.fromEntries(Object.entries(label.fields).map(([key, accepted]) => [
      key, !wrongPart.includes(key) && accepted.some((all) => all.every((value) => text(key).includes(normalize(value)))),
    ])),
    wrongPart,
    invented: label.empty.filter((key) => text(key)),
    notFindable: label.find.filter((value) => !card.includes(normalize(value))),
  };
}
