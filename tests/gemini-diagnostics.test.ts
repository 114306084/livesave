import { expect, it } from "vitest";
import { geminiHttpDiagnostic } from "../src/contracts/gemini";

it.each([
  [400, "responseJsonSchema anyOf is invalid. sensitive-value", "invalid_schema"],
  [400, "sensitive-value", "invalid_request"],
  [403, "sensitive-value", "permission"],
  [404, "sensitive-value", "model_unavailable"],
  [429, "sensitive-value", "quota"],
])("classifies HTTP %i without retaining provider content", (status, message, reason) => {
  expect(geminiHttpDiagnostic(status, message)).toEqual({ httpStatus: status, reason });
});
