import { createIntl } from "../../src/core/index.js";
import { defineErrors, errorMessages, p, validationCodes } from "../../src/errors/index.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";

/** A registry using every param type. */
export const apiErrors = defineErrors({
  name: "example-api",
  version: "1.0.0",
  typeBase: "https://errors.example.com/",
  extends: [validationCodes],
  domains: ["auth", "credits", "checkout", "files"],
  enums: { plan: ["free", "pro"] },
  codes: {
    "auth.email_taken": {
      status: 409,
      surface: "field",
      params: { email: p.string() },
      title: "Email already registered",
    },
    "auth.locked": {
      status: 423,
      surface: "screen",
      params: { until: p.datetime(), attempts: p.integer() },
    },
    "auth.rate_limited": { status: 429, retryable: true, safeDetails: true },
    "credits.insufficient": {
      status: 402,
      params: { required: p.integer(), balance: p.integer(), resetsAt: p.datetime().optional() },
    },
    "credits.ratio": { status: 422, params: { ratio: p.number() } },
    "credits.trial": { status: 403, params: { active: p.boolean() } },
    "credits.plan": { status: 403, params: { plan: p.enum("plan") } },
    "checkout.price_changed": { status: 409, params: { total: p.money() } },
    "checkout.expires": { status: 410, params: { on: p.date() } },
    "checkout.currency": { status: 422, params: { currency: p.currency() } },
    "checkout.unavailable": {
      status: 409,
      params: { items: p.list(p.object({ name: p.string(), sku: p.string() })) },
    },
    "files.too_large": { status: 413, params: { size: p.bytes(), wait: p.durationSeconds() } },
    "files.tags": { status: 422, surface: "field", params: { tags: p.list(p.string()) } },
    "files.secret": { status: 500, visibility: "internal", description: "Storage outage" },
  },
});

export type ApiErrors = typeof apiErrors;

const validation = {
  failed: { message: "Some fields need attention." },
  required: { message: "Required." },
  min: { message: "Must be at least {min, number}." },
  max: { message: "Must be at most {max, number}." },
  greater_than: { message: "Must be greater than {min, number}." },
  less_than: { message: "Must be less than {max, number}." },
  min_date: { message: "Must be {min} or later." },
  max_date: { message: "Must be {max} or earlier." },
  min_length: {
    message: "Must be at least {min, plural, one {# character} other {# characters}}.",
  },
  max_length: { message: "Must be at most {max, plural, one {# character} other {# characters}}." },
  length: { message: "Must be exactly {length} long." },
  one_of: { message: "Choose one of {values}." },
  format: { message: "Invalid {format}." },
  type: { message: "Expected {expected}." },
} as const;

/** English errors catalog, checked against the registry. */
export const enErrors = errorMessages(
  apiErrors,
  icuSyntax,
)({
  auth: {
    email_taken: {
      message: "{email} is already registered.",
      title: "Email taken",
      action: "Sign in instead",
    },
    locked: {
      message: "Locked until {until} after {attempts, plural, one {# attempt} other {# attempts}}.",
      title: "Account locked",
    },
    rate_limited: { message: "Slow down." },
  },
  credits: {
    insufficient: {
      message: "You need {required, plural, one {# credit} other {# credits}}; you have {balance}.",
    },
    ratio: { message: "Ratio {ratio, number} is too high." },
    trial: { message: "{active, select, true {Trial active} other {No trial}}." },
    plan: { message: "Requires the {plan} plan." },
  },
  checkout: {
    price_changed: { message: "Total is now {total}." },
    expires: { message: "Expires on {on}." },
    currency: { message: "{currency} is not supported." },
    unavailable: { message: "Unavailable: {items}." },
  },
  files: {
    too_large: { message: "File is {size}; wait {wait}." },
    tags: { message: "Bad tags: {tags}." },
    secret: { message: "Storage is down." },
  },
  validation,
  request: {
    malformed: { message: "Malformed request." },
    not_found: { message: "Not found." },
    body_too_large: { message: "Request too large." },
  },
  enums: {
    plan: { free: "Free", pro: "Pro", _other: "another" },
    length_unit: { characters: "characters", items: "items" },
  },
  generic: {
    client: { message: "That didn't work. Check and try again." },
    server: { message: "Something went wrong on our side." },
    network: { message: "You appear to be offline." },
  },
  support: "Error ID: {id}",
});

/** Thai errors catalog (only what the tests switch to). */
export const thErrors = errorMessages(
  apiErrors,
  icuSyntax,
)({
  ...enErrors,
  auth: {
    ...enErrors.auth,
    email_taken: { message: "{email} ถูกใช้แล้ว", title: "อีเมลถูกใช้แล้ว" },
  },
  credits: { ...enErrors.credits, plan: { message: "ต้องใช้แพ็กเกจ {plan}" } },
  validation: {
    ...validation,
    min_length: { message: "ต้องมีอย่างน้อย {min} ตัวอักษร" },
  },
  enums: { ...enErrors.enums, plan: { free: "ฟรี", pro: "โปร" } },
  generic: {
    client: { message: "ไม่สำเร็จ" },
    server: { message: "เกิดข้อผิดพลาด" },
    network: { message: "ออฟไลน์" },
  },
});

/** Creates an ICU intl instance with the English and Thai error catalogs. */
export function createErrorsIntl() {
  return createIntl({
    defaultLocale: "en",
    locales: { en: { errors: enErrors }, th: { errors: thErrors } },
    syntax: icuSyntax,
  });
}
