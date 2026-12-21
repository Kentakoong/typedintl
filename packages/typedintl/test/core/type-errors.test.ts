import { describe, expect, it } from "vitest";
import { tscErrors } from "../helpers/tsc-program.js";

const usage = `import { createIntl, msg } from "@typedintl/core";
import { icuSyntax } from "@typedintl/core/syntax/icu";

const en = {
  home: { title: "Home", greeting: "Hello {name}" },
  icu: { two: "Hi {first} {last}", count: "{n, plural, one {# item} other {# items}}" },
} as const;
const { t } = createIntl({ defaultLocale: "en", locales: { en } });
const icu = createIntl({ defaultLocale: "en", locales: { en }, syntax: icuSyntax }).t;

export const errors = [
  t("home.titel"),
  t("home.greeting"),
  t("home.greeting", { nam: "Ada" }),
  icu("icu.two", { first: "Ada" }),
  icu("icu.two", { first: "Ada", last: true }),
  icu("icu.count", { n: "2" }),
  t.scope("home")("titel"),
  t(msg("home.titel")),
  icu("icu.two"),
  icu("icu.two", { first: "Ada", last: 1 }),
  t("home.greeting", { name: 1 }),
];
`;

const lastOverload =
  "error TS2769: No overload matches this call.\nThe last overload gave the following error.\n";

describe("type error messages", () => {
  it("name the key union, the missing param or the wrong one", { timeout: 60_000 }, () => {
    // The string-key overload is declared first (cost) and again last, and a one-argument overload
    // that never matches just before it: TypeScript reports the last overload that takes the call's
    // number of arguments, so a key called without its params names them, and every other error
    // reads as it does with one string-key overload declared last.
    const errors = tscErrors({ "usage.ts": usage }, "usage.ts");
    expect(errors).toHaveLength(11);
    expect(errors[0]).toBe(
      `${lastOverload}Argument of type '"home.titel"' is not assignable to parameter of type '"home.greeting" | "home.title" | "icu.count" | "icu.two"'.`,
    );
    expect(errors[1]).toBe(
      `${lastOverload}Argument of type '"home.greeting"' is not assignable to parameter of type '"home.greeting" & { readonly "typedintl: this message needs params": { readonly name: string; }; }'.\nType 'string' is not assignable to type '{ readonly "typedintl: this message needs params": { readonly name: string; }; }'.`,
    );
    expect(errors[2]).toBe(
      `${lastOverload}Object literal may only specify known properties, but 'nam' does not exist in type 'Exact<{ readonly name: string; }, { readonly name: string; }>'. Did you mean to write 'name'?`,
    );
    expect(errors[3]).toContain(
      `${lastOverload}Property 'last' is missing in type '{ first: string; }' but required in type`,
    );
    expect(errors[4]).toBe(`${lastOverload}Type 'boolean' is not assignable to type 'string'.`);
    expect(errors[5]).toBe(`${lastOverload}Type 'string' is not assignable to type 'number'.`);
    expect(errors[6]).toBe(
      `${lastOverload}Argument of type '"titel"' is not assignable to parameter of type '"greeting" | "title"'.`,
    );
    expect(errors[7]).toBe(
      `${lastOverload}Argument of type 'MessageDescriptor<"home.titel", undefined>' is not assignable to parameter of type '"home.greeting" | "home.title" | "icu.count" | "icu.two"'.`,
    );
    expect(errors[8]).toContain(
      `'"icu.two" & { readonly "typedintl: this message needs params": { readonly first: `,
    );
    expect(errors[8]).toContain("readonly last: ");
    // A number for a plain placeholder: the error names both types.
    expect(errors[9]).toBe(`${lastOverload}Type 'number' is not assignable to type 'string'.`);
    expect(errors[10]).toBe(`${lastOverload}Type 'number' is not assignable to type 'string'.`);
  });
});
