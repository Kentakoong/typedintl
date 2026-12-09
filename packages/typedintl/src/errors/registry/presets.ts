import { defineErrors } from "../contract.js";

/**
 * Preset for request validation: `validation.{failed,required,min,max,greater_than,less_than,
 * min_date,max_date,min_length,max_length,length,one_of,format,type}` and
 * `request.{malformed,not_found,body_too_large}`. Zod and other Standard Schema issues map onto
 * these codes on both the client and the server: inclusive number bounds to `min` / `max`,
 * exclusive ones (`gt`, `lt`, `positive`) to `greater_than` / `less_than`, date bounds to
 * `min_date` / `max_date` with an RFC 3339 `datetime` param.
 *
 * @example
 * ```ts
 * defineErrors({ name: "api", version: "1.0.0", extends: [validationCodes], domains: [], codes: {} });
 * ```
 */
// Params are plain data (not `p.*()` calls) so the preset tree-shakes out of bundles that do not use it.
export const validationCodes = /* @__PURE__ */ defineErrors({
  name: "typedintl-validation",
  version: "1.0.0",
  domains: [
    { id: "validation", description: "Input validation, shared by client and server" },
    { id: "request", description: "Requests the server cannot process" },
  ],
  enums: { length_unit: ["characters", "items"] },
  codes: {
    "validation.failed": {
      origin: "both",
      status: 422,
      surface: "form",
      title: "Validation failed",
    },
    "validation.required": {
      origin: "both",
      status: 422,
      surface: "field",
      title: "Required value missing",
    },
    "validation.min": {
      origin: "both",
      status: 422,
      surface: "field",
      params: { min: { type: "number" } },
      title: "Value too small",
    },
    "validation.max": {
      origin: "both",
      status: 422,
      surface: "field",
      params: { max: { type: "number" } },
      title: "Value too large",
    },
    "validation.greater_than": {
      origin: "both",
      status: 422,
      surface: "field",
      params: { min: { type: "number" } },
      title: "Value too small",
    },
    "validation.less_than": {
      origin: "both",
      status: 422,
      surface: "field",
      params: { max: { type: "number" } },
      title: "Value too large",
    },
    "validation.min_date": {
      origin: "both",
      status: 422,
      surface: "field",
      params: { min: { type: "datetime" } },
      title: "Date too early",
    },
    "validation.max_date": {
      origin: "both",
      status: 422,
      surface: "field",
      params: { max: { type: "datetime" } },
      title: "Date too late",
    },
    "validation.min_length": {
      origin: "both",
      status: 422,
      surface: "field",
      params: {
        min: { type: "integer" },
        unit: { type: "enum", enum: "length_unit", optional: true },
      },
      title: "Too short",
    },
    "validation.max_length": {
      origin: "both",
      status: 422,
      surface: "field",
      params: {
        max: { type: "integer" },
        unit: { type: "enum", enum: "length_unit", optional: true },
      },
      title: "Too long",
    },
    "validation.length": {
      origin: "both",
      status: 422,
      surface: "field",
      params: {
        length: { type: "integer" },
        unit: { type: "enum", enum: "length_unit", optional: true },
      },
      title: "Wrong length",
    },
    "validation.one_of": {
      origin: "both",
      status: 422,
      surface: "field",
      params: { values: { type: "list", of: { type: "string" } } },
      title: "Value not allowed",
    },
    "validation.format": {
      origin: "both",
      status: 422,
      surface: "field",
      params: { format: { type: "string" } },
      title: "Invalid format",
    },
    "validation.type": {
      origin: "both",
      status: 422,
      surface: "field",
      params: { expected: { type: "string" } },
      title: "Wrong type",
    },
    "request.malformed": { status: 400, surface: "toast", title: "Malformed request" },
    "request.not_found": { status: 404, surface: "screen", title: "Not found" },
    "request.body_too_large": {
      status: 413,
      surface: "toast",
      params: { limit: { type: "bytes", optional: true } },
      title: "Request body too large",
    },
  },
});

/** Type of the {@link validationCodes} preset. */
export type ValidationCodes = typeof validationCodes;
