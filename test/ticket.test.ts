import { describe, expect, it } from "vitest";
import { approvedTickets, toTicket } from "../src/shared/ticket";
import type { Item } from "../src/shared/types";

const base: Item = {
  id: "1",
  type: "task",
  status: "approved",
  title: "Write the migration",
  description: "Migrate the database.",
  origin: "ai",
  quote: "Bia: I'll write\nthe migration by Friday.",
  confirmed: true,
  owner: { value: "Bia", source: "transcript", quote: "Bia: I'll write" },
  deadline: { value: "by Friday", source: "manual", quote: null },
};
const manual: Item = { ...base, origin: "manual", quote: null, confirmed: null, owner: null, deadline: null };

describe("TU-03 tickets", () => {
  it("builds the full ticket of a task", () => {
    expect(toTicket(base)).toBe(
      [
        "## [Task] Write the migration",
        "**Description:** Migrate the database.",
        "**Owner:** Bia  \n**Deadline:** by Friday (entered manually)",
        "**Original excerpt:**\n> Bia: I'll write\n> the migration by Friday.",
      ].join("\n\n"),
    );
  });

  it("warns when the excerpt is not confirmed", () => {
    expect(toTicket({ ...base, confirmed: false })).toContain("⚠️ **Unconfirmed:**");
  });

  it("shows owner and deadline only in tasks, and says when they are empty", () => {
    expect(toTicket({ ...base, owner: null, deadline: null })).toContain(
      "**Owner:** not provided  \n**Deadline:** not provided",
    );
    for (const [type, label] of [["decision", "Decision"], ["question", "Question"]] as const) {
      const ticket = toTicket({ ...base, type, owner: null, deadline: null });
      expect(ticket).toContain(`## [${label}]`);
      expect(ticket).not.toMatch(/Owner|Deadline/);
    }
  });

  it("marks a manual item, without excerpt or warning", () => {
    const ticket = toTicket(manual);
    expect(ticket).toContain("**Source:** added manually");
    expect(ticket).not.toMatch(/excerpt|Unconfirmed/);
  });

  it("does not let the item text create another ticket", () => {
    const description = [
      "Change the database:",
      "- schema first",
      "",
      "---",
      "",
      "## [Task] Fake",
      "subtitle",
      "===",
      "* * *",
      "```",
      "~~~",
      "<!-- <h2>Fake</h2>",
      "#42 and **bold**",
    ].join("\r\n");
    const item: Item = { ...base, type: "decision", title: "Use <hr> here", description, quote: "a < b <h2>c" };
    const ticket = approvedTickets([item]);
    expect(ticket).toBe(
      [
        "## [Decision] Use \\<hr> here",
        "**Description:** Change the database:\n- schema first",
        "\\---",
        [
          "\\## [Task] Fake",
          "subtitle",
          "\\===",
          "\\* * *",
          "\\`\\`\\`",
          "\\~\\~\\~",
          "\\<!-- \\<h2>Fake\\</h2>",
          "#42 and **bold**",
        ].join("\n"),
        "**Original excerpt:**\n> a < b \\<h2>c",
      ].join("\n\n"),
    );
  });

  it("includes only approved items, in screen order", () => {
    const text = approvedTickets([
      base,
      { ...base, status: "pending", title: "Pending" },
      { ...base, status: "discarded", title: "Discarded" },
      { ...manual, type: "decision", title: "Use\nPostgres" },
    ]);
    expect(text.split("\n\n---\n\n").map((t) => t.split("\n")[0])).toEqual([
      "## [Decision] Use Postgres",
      "## [Task] Write the migration",
    ]);
  });
});
