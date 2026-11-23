export const geminiFreeModel = "gemini-3.5-flash-lite";
export const geminiModelEndpoint = `https://generativelanguage.googleapis.com/v1beta/models/${geminiFreeModel}`;

export type GeminiHttpDiagnostic = {
  httpStatus: number;
  reason: "invalid_schema" | "invalid_request" | "authentication" | "permission"
    | "model_unavailable" | "quota" | "service_error" | "unexpected_http";
};

export function geminiHttpDiagnostic(httpStatus: number, apiMessage: unknown): GeminiHttpDiagnostic {
  let reason: GeminiHttpDiagnostic["reason"];
  switch (httpStatus) {
    case 400:
      reason = typeof apiMessage === "string" && /response.?json.?schema|response.?schema|anyOf/i.test(apiMessage)
        ? "invalid_schema" : "invalid_request";
      break;
    case 401: reason = "authentication"; break;
    case 403: reason = "permission"; break;
    case 404: reason = "model_unavailable"; break;
    case 429: reason = "quota"; break;
    default: reason = httpStatus >= 500 ? "service_error" : "unexpected_http";
  }
  return { httpStatus, reason };
}
