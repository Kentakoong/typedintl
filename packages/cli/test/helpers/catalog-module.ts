/**
 * A catalog module holding `words`, written as `JSON.stringify(words, null, indent)` prints them
 * after `export default `: values keep their lines, and a value on the first line moves
 * {@link MODULE_PREFIX_LENGTH} columns to the right.
 *
 * @param words - The catalog's words.
 * @param indent - `JSON.stringify` indentation. @default none (one line)
 * @returns The module's source.
 */
export const catalogModule = (words: unknown, indent?: number): string =>
  `export default ${JSON.stringify(words, null, indent)};\n`;

/** The length of `export default `, which {@link catalogModule} puts before the words. */
export const MODULE_PREFIX_LENGTH = "export default ".length;
