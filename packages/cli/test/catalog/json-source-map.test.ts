import { describe, expect, it } from "vitest";
import {
  JsonLocationError,
  parseJsonWithLocations,
  type ParsedValueNode,
} from "../../src/catalog/json-source-map.js";

/** The parsed tree as a plain value (primitives other than strings are kept as their text). */
function plain(node: ParsedValueNode): unknown {
  if (node.kind === "string") return node.value;
  if (node.kind === "array") return node.value.map(plain);
  return Object.fromEntries([...node.value].map(([key, child]) => [key, plain(child)]));
}

const accepts = (source: string): boolean => {
  try {
    parseJsonWithLocations(source);
    return true;
  } catch {
    return false;
  }
};

const parsesWithJson = (source: string): boolean => {
  try {
    JSON.parse(source);
    return true;
  } catch {
    return false;
  }
};

describe("parseJsonWithLocations", () => {
  it("accepts exactly the strings JSON.parse accepts", () => {
    const inputs = [
      '"a\nb"',
      '"a\tb"',
      '"\u0000"',
      String.raw`"\x41"`,
      String.raw`"\a"`,
      String.raw`"\'"`,
      String.raw`"\uZZZZ"`,
      String.raw`"\u12"`,
      String.raw`"\u12G4"`,
      '"\\',
      String.raw`"\"\\\/\b\f\n\r\t\u00e9\uD83D\uDE00"`,
      '{"k\ney": "v"}',
      '{"key": "v\u007f"}',
    ];
    for (const input of inputs) {
      expect([input, accepts(input)]).toEqual([input, parsesWithJson(input)]);
    }
  });

  it("decodes every JSON escape as JSON.parse does", () => {
    const source = String.raw`{"s": "\"\\\/\b\f\n\r\t\u00e9\uD83D\uDE00\u2028"}`;
    expect(plain(parseJsonWithLocations(source))).toEqual(JSON.parse(source));
  });

  it("reports an invalid escape or control character with its position", () => {
    const cases: [string, number, number][] = [
      ['{\n  "a": "\\uZZZZ"\n}', 2, 10],
      ['{\n  "a": "x\\q"\n}', 2, 11],
      ['{\n  "a": "line\nbreak"\n}', 2, 13],
    ];
    for (const [source, line, column] of cases) {
      let caught: unknown;
      try {
        parseJsonWithLocations(source);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(JsonLocationError);
      expect(caught).toMatchObject({ line, column });
    }
  });
});
