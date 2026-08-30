const BOT_NAME_MAX_BYTES = 100;
const FORBIDDEN_CONTROL = /[\u0000-\u001F\u007F-\u009F]/u;
const FORBIDDEN_SEPARATOR = /[\u2028\u2029]/u;
const FORBIDDEN_BIDI = /[\u202A-\u202E\u2066-\u2069]/u;
const SURROGATE = /[\uD800-\uDFFF]/u;

function invalidName(message: string): Error & { statusCode: 400 } {
  const error = new Error(`bot name ${message}`) as Error & { statusCode: 400 };
  error.statusCode = 400;
  return error;
}

export function normalizeBotName(value: unknown): string {
  if (typeof value !== "string") throw invalidName("must be a string");
  const name = value.trim();
  if (!name) throw invalidName("must not be empty after trimming");
  if (SURROGATE.test(name)) throw invalidName("contains invalid Unicode");
  if (FORBIDDEN_CONTROL.test(name)) throw invalidName("contains a forbidden control character");
  if (FORBIDDEN_SEPARATOR.test(name)) throw invalidName("contains a forbidden separator");
  if (FORBIDDEN_BIDI.test(name)) throw invalidName("contains a forbidden bidi control");
  if (Buffer.byteLength(name, "utf8") > BOT_NAME_MAX_BYTES) {
    throw invalidName(`must be at most ${BOT_NAME_MAX_BYTES} UTF-8 bytes`);
  }
  return name;
}

function safeLegacyName(value: string): string {
  let wellFormed = "";
  for (let index = 0; index < value.length; index += 1) {
    const first = value.charCodeAt(index);
    if (first >= 0xD800 && first <= 0xDBFF) {
      const second = value.charCodeAt(index + 1);
      if (second >= 0xDC00 && second <= 0xDFFF) {
        wellFormed += value[index] + value[index + 1];
        index += 1;
      } else {
        wellFormed += "�";
      }
    } else if (first >= 0xDC00 && first <= 0xDFFF) {
      wellFormed += "�";
    } else {
      wellFormed += value[index];
    }
  }

  const safe = wellFormed
    .replace(/[\u0000-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]/gu, "�")
    .trim();
  return safe || "Agent";
}

export function duplicateBotName(source: string): string {
  const suffix = " copy";
  const prefixLimit = BOT_NAME_MAX_BYTES - Buffer.byteLength(suffix, "utf8");
  let prefix = "";
  let bytes = 0;
  for (const character of safeLegacyName(source)) {
    const nextBytes = Buffer.byteLength(character, "utf8");
    if (bytes + nextBytes > prefixLimit) break;
    prefix += character;
    bytes += nextBytes;
  }
  return normalizeBotName(prefix + suffix);
}