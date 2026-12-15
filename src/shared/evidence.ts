import type { Evidence } from "./types";

const QUOTE_MARK = /["'`´“”„‟‘’‚‛«»‹›]/;
const WHITESPACE = /\s/;

/** A text prepared for searching, with the position in the original of each of its characters. */
export type Searchable = { original: string; text: string; starts: number[]; ends: number[] };

/**
 * Only case, whitespace runs and quote style are ignored. Accents and punctuation count.
 * Slow on a long transcript, so prepare it once and reuse it for all the searches.
 */
export function toSearchable(original: string): Searchable {
  const starts: number[] = [];
  const ends: number[] = [];
  let text = "";
  let position = 0;
  let spaceStart = -1;
  const add = (characters: string, start: number, end: number) => {
    text += characters;
    for (let i = 0; i < characters.length; i++) {
      starts.push(start);
      ends.push(end);
    }
  };
  for (const character of original) {
    const start = position;
    position += character.length;
    if (WHITESPACE.test(character)) {
      if (spaceStart < 0) spaceStart = start;
      continue;
    }
    if (spaceStart >= 0 && text !== "") add(" ", spaceStart, start);
    spaceStart = -1;
    add(QUOTE_MARK.test(character) ? '"' : character.toLowerCase(), start, position);
  }
  return { original, text, starts, ends };
}

const WORD = String.raw`[\p{L}\p{M}\p{N}_]`;
const HYPHEN = String.raw`[-‐‑]`;
const DASH = String.raw`[-‐-–−]`;
const APOSTROPHE = "['’‘`´]";
/** The start of a number such as 15 000. In "10:30 200 pessoas" the space separates two numbers. */
const FIRST_DIGITS = String.raw`(?<!\p{N}[.,:/]?)\p{N}{1,3}`;
const THREE_DIGITS = String.raw`\p{N}{3}(?!\p{N})`;

/** Matches a position inside a word or a number, where a cut would change what was said. */
const INSIDE_WORD = new RegExp(
  [
    `(?<=${WORD})(?=${WORD})`,
    // after-sales, won't. The English possessive can be left out: "Ana" is whole in "Ana's".
    `(?<=${WORD})(?=${HYPHEN}${WORD})|(?<=${WORD}${HYPHEN})(?=${WORD})`,
    `(?<=${WORD})(?=${APOSTROPHE}(?![sS](?!${WORD}))${WORD})|(?<=${WORD}${APOSTROPHE})(?=${WORD})`,
    // 1.500, 10:30, 15/12/2026, 10–15
    String.raw`(?<=\p{N})(?=(?:[.,:/]|${DASH})\p{N})|(?<=\p{N}[.,:/])(?=\p{N})`,
    // 15 000
    String.raw`(?<=${FIRST_DIGITS})(?=\s+${THREE_DIGITS})|(?<=${FIRST_DIGITS}\s+)(?=${THREE_DIGITS})`,
    // -15, -R$ 15
    String.raw`(?<=${DASH}|\+)(?=(?:\p{L}{0,3}\p{Sc}\s*)?\p{N})`,
  ].join("|"),
  "uy",
);

function splitsWord(text: string, index: number): boolean {
  INSIDE_WORD.lastIndex = index;
  return INSIDE_WORD.test(text);
}

export type Range = { start: number; end: number };

/**
 * Where `needle` appears in `source` without cutting a word or number at either end, as positions in
 * the original text. Word limits are checked there too, because the search text has fewer details.
 * Uses Knuth-Morris-Pratt: repeated indexOf calls take seconds on long repetitive text.
 */
function* findWhole({ original, text, starts, ends }: Searchable, needle: string): Generator<Range> {
  if (needle === "" || needle.length > text.length) return;
  const fallback = new Uint32Array(needle.length);
  for (let i = 1, matched = 0; i < needle.length; i++) {
    while (matched > 0 && needle[i] !== needle[matched]) matched = fallback[matched - 1]!;
    if (needle[i] === needle[matched]) matched++;
    fallback[i] = matched;
  }
  for (let i = 0, matched = 0; i < text.length; i++) {
    while (matched > 0 && text[i] !== needle[matched]) matched = fallback[matched - 1]!;
    if (text[i] === needle[matched]) matched++;
    if (matched < needle.length) continue;
    matched = fallback[matched - 1]!;
    const first = i + 1 - needle.length;
    const start = starts[first]!;
    const end = ends[i]!;
    // One original character can take several positions in the search text.
    if (starts[first - 1] === start || starts[i + 1] === starts[i]) continue;
    if (!splitsWord(original, start) && !splitsWord(original, end)) yield { start, end };
  }
}

/** Where the quote first appears whole in the transcript, or null if it is not there. */
export function findRange(transcript: Searchable, quote: string): Range | null {
  return findWhole(transcript, toSearchable(quote).text).next().value ?? null;
}

/** The passage exactly as it is in the transcript, or null if the quote is not there. */
export function findQuote(transcript: Searchable, quote: string): string | null {
  const range = findRange(transcript, quote);
  return range ? transcript.original.slice(range.start, range.end) : null;
}

type Suggestion = { value: string; quote: string } | null;

/**
 * The quote must be whole in the transcript, so a clipped one cannot hide a longer word. Its ends are
 * then real word limits, and the value can be checked inside the quote alone.
 */
function checkSuggestion(transcript: Searchable, suggestion: Suggestion, meaningful: RegExp): Evidence | null {
  if (!suggestion || !meaningful.test(suggestion.value)) return null;
  const quote = findQuote(transcript, suggestion.quote);
  const value = quote && findQuote(toSearchable(quote), suggestion.value);
  // The value goes into a single-line field.
  return value ? { value: value.replace(/\s+/g, " "), source: "transcript", quote } : null;
}

/** A quote with nothing but the name proves the person exists, not that the task is theirs. */
export function checkOwner(transcript: Searchable, suggestion: Suggestion): Evidence | null {
  const owner = checkSuggestion(transcript, suggestion, /\p{L}/u);
  if (!owner) return null;
  const quote = owner.quote!;
  let position = 0;
  for (const name of findWhole(toSearchable(quote), toSearchable(owner.value).text)) {
    if (/\p{L}/u.test(quote.slice(position, name.start))) return owner;
    position = name.end;
  }
  return /\p{L}/u.test(quote.slice(position)) ? owner : null;
}

export function checkDeadline(transcript: Searchable, suggestion: Suggestion): Evidence | null {
  return checkSuggestion(transcript, suggestion, /[\p{L}\p{N}]/u);
}
