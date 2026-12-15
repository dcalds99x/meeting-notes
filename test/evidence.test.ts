import { describe, expect, it } from "vitest";
import * as evidence from "../src/shared/evidence";

type Suggestion = Parameters<typeof evidence.checkOwner>[1];
const findQuote = (text: string, quote: string) => evidence.findQuote(evidence.toSearchable(text), quote);
const checkOwner = (text: string, owner: Suggestion) => evidence.checkOwner(evidence.toSearchable(text), owner);
const checkDeadline = (text: string, deadline: Suggestion) =>
  evidence.checkDeadline(evidence.toSearchable(text), deadline);

const quoteExists = (text: string, quote: string) => findQuote(text, quote) !== null;

const transcript = "Ana:  We will use “Postgres”\r\n in the project.\nBia: I write the café menu by Friday.\nCaio: the bananas were good.";

describe("TU-01 excerpt", () => {
  it.each([
    ["nothing", "I write the café menu by Friday."],
    ["case", "I WRITE THE CAFÉ MENU"],
    ["spaces and line breaks", "  we   will use “Postgres” in\tthe project. "],
    ["quote style", "We will use 'Postgres' in the project"],
    ["speaker boundaries", "in the project. Bia: I write"],
  ])("accepts a difference in %s", (_name, quote) => expect(quoteExists(transcript, quote)).toBe(true));

  it.each([
    ["accents", "I write the cafe menu"],
    ["punctuation", "I write, the café menu"],
    ["words", "I make the café menu"],
    ["a removed space", "Iwrite"],
    ["removed quote marks", "We will use Postgres"],
    ["an empty quote", ""],
    ["only spaces", " \n "],
  ])("refuses a difference in %s", (_name, quote) => expect(quoteExists(transcript, quote)).toBe(false));
});

describe("TU-01 literal passage", () => {
  it.each([
    ["case, spaces and quote marks", transcript, " WE WILL use 'Postgres' IN the project. ", "We will use “Postgres”\r\n in the project."],
    ["a letter that changes length in lowercase", "İİ Ana: yes, İzmir. End", "ana: YES, İzmir.", "Ana: yes, İzmir."],
    ["emoji", "😀 Ana: yes 😀", "ana: yes 😀", "Ana: yes 😀"],
  ])("returns the transcript text: %s", (_name, text, quote, expected) => {
    expect(findQuote(text, quote)).toBe(expected);
  });

  it("does not mistake i for İ", () => expect(findQuote("İ", "i")).toBeNull());
});

describe("TU-01 cut excerpt", () => {
  it.each([
    ["end of a word", "Let's review the planning.", "Let's review the plan"],
    ["start of a word", "Mariana: I write the report", "ana: I write the report"],
    ["start of a number", "I deliver on 15 January", "5 January"],
    ["end of a number", "It costs 150 dollars", "It costs 15"],
    ["thousands", "It costs 1,500 dollars", "500 dollars"],
    ["decimal", "It costs 1.5 million", "It costs 1."],
    ["time", "Meeting at 10:30", "Meeting at 10"],
    ["date", "I deliver on 12/15/2026", "I deliver on 12/15"],
    ["thousands split by a space", "It costs 15 000 dollars", "000 dollars"],
    ["thousands split by a space, at the end", "It costs 15\u202f000 dollars", "It costs 15"],
    ["millions split by spaces", "It costs 1 500 000 dollars", "It costs 1 500"],
    ["sign", "The balance is -15 dollars", "15 dollars"],
    ["typographic sign", "The balance is −15 dollars", "15 dollars"],
    ["sign before the currency", "The balance is -R$ 15", "R$ 15"],
    ["range", "It takes 10–15 days", "It takes 10"],
    ["start of a compound word", "Talk to after-sales today", "sales today"],
    ["end of a compound word", "Talk to after-sales today", "Talk to after"],
    ["word with an apostrophe", "I think we won't ship", "I think we won"],
  ])("refuses a cut: %s", (_name, text, quote) => expect(quoteExists(text, quote)).toBe(false));

  it.each([
    ["punctuation without a space", "Done.Next topic", "Done."],
    ["a number at the end of a clause", "It is 15, maybe 16.", "It is 15"],
    ["neighboring numbers", "At 10:30 200 people, in 2026 100", "200 people, in 2026"],
    ["a dash and a list marker", "- 15 dollars - sale", "15 dollars"],
    ["a value with its sign", "The balance is -15 dollars", "-15 dollars"],
    ["a whole compound word", "The after-sales team calls", "after-sales"],
    ["a whole match after a cut one", "Mariana: hi. Ana: hi.", "ana: hi."],
  ])("accepts %s", (_name, text, quote) => expect(quoteExists(text, quote)).toBe(true));
});

describe("TU-01 position", () => {
  const passage = (text: string, quote: string) => {
    const range = evidence.findRange(evidence.toSearchable(text), quote);
    return range && [range.start, text.slice(range.start, range.end)];
  };

  it("skips a cut match and points to the first whole one", () => {
    expect(passage("Due 15 January. No, 5 January. Yes, 5 January.", "5 january")).toEqual([20, "5 January"]);
  });

  it("is null when the excerpt is missing or always cut", () => {
    expect(passage("Due 15 January.", "5 January")).toBeNull();
    expect(passage("Due 15 January.", "Friday")).toBeNull();
  });
});

describe("TU-02 owner and deadline", () => {
  it("accepts values backed by their own excerpt", () => {
    expect(checkOwner(transcript, { value: "Bia", quote: "bia: I write the café menu" })).toEqual({
      value: "Bia",
      source: "transcript",
      quote: "Bia: I write the café menu",
    });
    expect(checkDeadline(transcript, { value: "by Friday", quote: "by Friday" })?.value).toBe("by Friday");
  });

  it.each([
    ["no suggestion", null],
    ["missing excerpt", { value: "Bia", quote: "Bia: I do everything" }],
    ["name outside the excerpt", { value: "Bia", quote: "I write the café menu" }],
    ["name inside another word", { value: "Ana", quote: "Caio: the bananas were good" }],
    ["excerpt with only the name", { value: "Bia", quote: "Bia:" }],
    ["empty name", { value: " ", quote: "Bia: I write" }],
  ])("leaves the owner empty: %s", (_name, suggestion) => expect(checkOwner(transcript, suggestion)).toBeNull());

  it.each(["?", "...", "42", "4.2"])("does not accept %s as an owner", (value) => {
    expect(checkOwner("Ana: who reviews? It is 42 ... or 4.2", { value, quote: "Ana: who reviews? It is 42 ... or 4.2" })).toBeNull();
  });

  it("does not accept punctuation as a deadline", () => {
    expect(checkDeadline("Ana: by when?", { value: "?", quote: "Ana: by when?" })).toBeNull();
  });

  it("does not cut the value inside the excerpt", () => {
    const text = "Ana-Maria: I deliver in 15 000 hours, to after-sales.";
    expect(checkOwner(text, { value: "Ana", quote: "Ana-Maria: I deliver" })).toBeNull();
    expect(checkDeadline(text, { value: "000 hours", quote: "in 15 000 hours" })).toBeNull();
    expect(checkDeadline(text, { value: "15 000 hours", quote: "in 15 000 hours" })?.value).toBe("15 000 hours");
    expect(checkOwner("It's Ana's job", { value: "Ana", quote: "It's Ana's job" })?.value).toBe("Ana");
  });

  it("returns the value and excerpt as they are in the transcript, with the value on one line", () => {
    expect(checkDeadline("BIA: I deliver by\r\n  friday.", { value: "by Friday", quote: "bia: I deliver by Friday" })).toEqual({
      value: "by friday",
      source: "transcript",
      quote: "BIA: I deliver by\r\n  friday",
    });
  });

  it.each([
    ["converted to a date", { value: "12/18/2026", quote: "I write the café menu by Friday" }],
    ["missing excerpt", { value: "by Friday", quote: "I deliver by Friday" }],
  ])("leaves the deadline empty: %s", (_name, suggestion) => expect(checkDeadline(transcript, suggestion)).toBeNull());

  it("checks the name and deadline in the transcript, not only in the cut excerpt", () => {
    const text = "Mariana: I write the report by 15 January, at 10:30.";
    expect(checkOwner(text, { value: "Ana", quote: "ana: I write the report" })).toBeNull();
    expect(checkDeadline(text, { value: "5 January", quote: "5 January" })).toBeNull();
    expect(checkDeadline(text, { value: "5 January", quote: "by 15 January" })).toBeNull();
    expect(checkDeadline(text, { value: "at 10", quote: "15 January, at 10:30" })).toBeNull();
    expect(checkOwner(text, { value: "Mariana", quote: "Mariana: I write" })?.value).toBe("Mariana");
    expect(checkDeadline(text, { value: "15 January", quote: "by 15 January" })?.value).toBe("15 January");
  });

  it.each([
    ["repeated excerpt, missing value", "a ".repeat(100_000), { value: `${"a ".repeat(10)}b`, quote: "a" }],
    ["long excerpt and value", "a ".repeat(100_000), { value: `${"a ".repeat(25_000)}b`, quote: "a ".repeat(50_000) }],
    ["excerpt always cut", "a".repeat(200_000), { value: "a", quote: "a".repeat(100_000) }],
    ["excerpt with only the repeated name", "a ".repeat(100_000), { value: "a", quote: "a ".repeat(50_000) }],
  ])("does not hang on long repetitive text: %s", (_name, text, suggestion) => {
    const start = performance.now();
    expect(checkOwner(text, suggestion)).toBeNull();
    expect(performance.now() - start).toBeLessThan(1_000);
  });

  it("treats symbols in a name as text", () => {
    expect(checkOwner("R. (IT): I check", { value: "R. (IT)", quote: "R. (IT): I check" })?.value).toBe("R. (IT)");
    expect(checkOwner("Rxx: I check", { value: "R..", quote: "Rxx: I check" })).toBeNull();
  });
});
