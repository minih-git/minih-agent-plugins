/**
 * Reading the text of a file the user picked, for the address book import.
 *
 * Two facts make this its own module rather than four lines inside the panel: the
 * encoding, and the size. Both are easy to get subtly wrong and both are visible to
 * the user as garbage names or a frozen window.
 *
 * - **The encoding.** A CSV a Chinese Outlook, Excel or QQ Mail exports is very often
 *   GBK, not UTF-8. Decoding it as UTF-8 produces replacement characters in every
 *   name — the one failure mode where the import "works" and the book is ruined. So the
 *   bytes are tried as strict UTF-8 first (which also consumes a BOM correctly) and
 *   only a real decode failure falls back to GB18030, the superset of GBK that covers
 *   what those exporters actually emit.
 * - **The size.** The plugin process parses the text, so a 40 MiB file would be read
 *   into memory in the panel and then copied across the bridge before anyone noticed.
 *   `file.size` is known before reading, so the limit is checked there.
 */

/** How large an import file may be, in bytes. The plugin enforces the same number. */
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

/** `5 MiB`, for the sentence that refuses a file. */
export const MAX_IMPORT_LABEL = "5 MiB";

/** Whether a picked file is small enough to read at all. */
export function fileTooLarge(file) {
  const size = Number(file?.size ?? 0);
  return Number.isFinite(size) && size > MAX_IMPORT_BYTES;
}

/**
 * One file's bytes as text: strict UTF-8 (BOM included), else GB18030.
 *
 * `fatal: true` is the whole point — a lenient UTF-8 decode never throws, so a GBK
 * file would come back as a string full of `�` instead of falling through.
 */
export function decodeImportText(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes ?? []);
  try {
    // `ignoreBOM: false` is the default and is what strips a leading BOM; the encoder
    // that wrote it did not mean it as a character.
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(view), encoding: "utf-8" };
  } catch {
    // Not UTF-8: the domestic exporters' GBK, which GB18030 decodes as a superset.
    return { text: new TextDecoder("gb18030").decode(view), encoding: "gb18030" };
  }
}
