import { ITEM_TYPES, type Evidence, type Item, type ItemType } from "./types";

export const TYPE_LABELS: Record<ItemType, string> = {
  decision: "Decision",
  task: "Task",
  question: "Question",
};

/** Shows HTML tags as text: a live <h2>, <hr> or <!-- would change the tickets around it. */
const escapeHtml = (text: string) =>
  text.replace(/(\\*)<(?=[a-z/!?])/gi, (match, slashes: string) =>
    slashes.length % 2 === 1 ? match : `${slashes}\\<`,
  );

const oneLine = (text: string) => escapeHtml(text.replace(/\s+/g, " ").trim());

const LINE_BREAK = /\r\n|\r|\n/;

/**
 * Keeps line breaks, lists and emphasis, but escapes the line starts that could end the ticket or
 * begin another: headings, thematic breaks, heading underlines and code fences.
 */
function multiline(text: string): string {
  return escapeHtml(text.trim())
    .split(LINE_BREAK)
    .map((line, index) => {
      if (index === 0) return line; // follows the field label, so it starts no block
      return line
        .replace(/^([ \t]*)(?=#{1,6}(?:[ \t]|$)|[-*_=][-*_= \t]*$)/, "$1\\")
        .replace(/^([ \t]*)(`{3,}|~{3,})/, (_match, indent: string, fence: string) => indent + fence.replace(/./g, "\\$&"));
    })
    .join("\n");
}

function field(evidence: Evidence | null): string {
  if (!evidence) return "not provided";
  return oneLine(evidence.value) + (evidence.source === "manual" ? " (entered manually)" : "");
}

export function toTicket(item: Item): string {
  const blocks = [`## [${TYPE_LABELS[item.type]}] ${oneLine(item.title)}`];
  if (item.origin === "ai" && !item.confirmed) {
    blocks.push("> ⚠️ **Unconfirmed:** the excerpt below was not found in the transcript.");
  }
  blocks.push(`**Description:** ${multiline(item.description) || "not provided"}`);
  if (item.type === "task") {
    // Two trailing spaces: a line break in every Markdown renderer.
    blocks.push(`**Owner:** ${field(item.owner)}  \n**Deadline:** ${field(item.deadline)}`);
  }
  if (item.origin === "manual") {
    blocks.push("**Source:** added manually");
  } else {
    const quote = escapeHtml(item.quote?.trim() ?? "");
    blocks.push(
      "**Original excerpt:**\n" +
        (quote ? quote.split(LINE_BREAK).map((line) => `> ${line}`.trimEnd()).join("\n") : "> (empty)"),
    );
  }
  return blocks.join("\n\n");
}

/** One ticket per approved item, in the order shown on screen. */
export function approvedTickets(items: Item[]): string {
  return ITEM_TYPES.flatMap((type) => items.filter((i) => i.type === type && i.status === "approved"))
    .map(toTicket)
    .join("\n\n---\n\n");
}
