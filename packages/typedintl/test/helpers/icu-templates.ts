/** Seeded generator of valid ICU templates for round-trip and registry tests. */
import { pick } from "./complexity.js";

/** A random valid ICU template (depth-limited), covering every construct the packer encodes. */
export function validTemplate(random: () => number, depth = 0): string {
  const parts: string[] = [];
  const count = 1 + Math.floor(random() * 4);
  for (let index = 0; index < count; index++) parts.push(validPart(random, depth));
  return parts.join("");
}

function validPart(random: () => number, depth: number): string {
  const nested = (): string =>
    depth >= 2 ? pick(random, ["x", "#", "y z"]) : validTemplate(random, depth + 1);
  const roll = Math.floor(random() * (depth >= 2 ? 4 : 9));
  switch (roll) {
    case 0:
      return pick(random, ["Hello ", "it''s ", "'{literal}' ", "ünï ", "😀 ", " "]);
    case 1:
      return "{name}";
    case 2:
      return pick(random, [
        "{count, number}",
        "{count, number, percent}",
        "{count, number, integer}",
      ]);
    case 3:
      return pick(random, ["plain", "a, b", "#hash"]);
    case 4:
      return `{count, plural, =0 {${nested()}} one {${nested()}} other {# ${nested()}}}`;
    case 5:
      return `{count, plural, offset:1 =1 {${nested()}} other {# ${nested()}}}`;
    case 6:
      return `{count, selectordinal, one {#st} two {#nd} few {#rd} other {#th ${nested()}}}`;
    case 7:
      return `{gender, select, male {${nested()}} female {${nested()}} other {${nested()}}}`;
    default:
      return `<b>${nested()}</b>`;
  }
}
