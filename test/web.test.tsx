// @vitest-environment jsdom
// The interface runs against the real API code, with the fake Codex behind it.
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { FastifyInstance } from "fastify";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/server/app";
import type { Meeting } from "../src/shared/types";
import { App } from "../src/web/App";

const sample = await readFile("test/sample.txt", "utf8");
let root: string;
let app: FastifyInstance;
let user: ReturnType<typeof userEvent.setup>;

beforeEach(async () => {
  history.replaceState(null, "", "/");
  root = await mkdtemp(path.join(os.tmpdir(), "meeting-notes-web-"));
  vi.stubEnv("CODEX_BIN", path.resolve("test/fake-codex.mjs"));
  app = buildApp({ dataDir: root });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const response = await app.inject({
      url,
      method: (init.method ?? "GET") as "GET",
      headers: init.headers as Record<string, string>,
      payload: init.body as string,
    });
    return { ok: response.statusCode < 400, json: async () => response.json() };
  });
  user = userEvent.setup(); // also installs a working clipboard
});

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await app.close();
  await rm(root, { recursive: true, force: true, maxRetries: 5 });
});

const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
const link = (name: string | RegExp) => screen.findByRole("link", { name });
const heading = (name: string | RegExp) => screen.findByRole("heading", { name }, { timeout: 10_000 });
const focusOn = async (name: string | RegExp) => {
  const target = await heading(name);
  await waitFor(() => expect(document.activeElement).toBe(target));
};
/** A text area turns every line break into LF, so a pasted text has only LF. */
const pasted = (text: string) => text.replace(/\r\n?/g, "\n");
/** The open item. */
const card = (name: string) => within(screen.getByRole("group", { name }));
/** A folded item. Its name has the status, the title and the details. */
const row = (name: string | RegExp) => button(name);
const press = (name: string | RegExp) => user.click(button(name));
const transcriptBox = () => screen.getByLabelText<HTMLTextAreaElement>("Transcript");
const goTo = (hash: string) => history.replaceState(null, "", hash);

async function analyze(text: string) {
  goTo("#/new");
  render(<App />);
  await user.click(transcriptBox());
  await user.paste(text);
  await press("Analyze");
}

async function openSample() {
  await analyze(sample);
  await heading("Decisions");
}

async function openItem(name: RegExp, title: string) {
  await user.click(row(name));
  return card(title);
}

/** Opens a saved meeting, with the sample's items changed as needed. */
async function openSaved(change: (meeting: Meeting) => void) {
  const created = await app.inject({ method: "POST", url: "/api/meetings", payload: { title: "Older", transcript: sample } });
  const meeting = created.json<Meeting>();
  change(meeting);
  await writeFile(path.join(root, `${meeting.id}.json`), JSON.stringify(meeting));
  goTo(`#/${meeting.id}`);
  render(<App />);
  await heading("Older");
}

/** Holds each request with this method until it is answered: true sends it, false makes it fail. */
function holdRequests(method: string) {
  const real = fetch;
  let answer!: (ok: boolean) => void;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (init?.method === method && !(await new Promise<boolean>((resolve) => (answer = resolve)))) throw new Error("offline");
    return real(url, init);
  });
  return (ok: boolean) => answer(ok);
}

/** Makes the next requests with this method fail as if the server had stopped. */
function failRequests(method: string) {
  const real = fetch;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (init?.method === method) throw new Error("offline");
    return real(url, init);
  });
  return () => vi.stubGlobal("fetch", real);
}

describe("TW-01 screens", () => {
  it("starts at the list, opens a meeting and goes back", async () => {
    await app.inject({ method: "POST", url: "/api/meetings", payload: { title: "Older", transcript: "[[fake:empty]]" } });
    render(<App />);
    await user.click(await link(/Older/));
    await focusOn("Older");
    expect(document.title).toBe("Older · Meeting Notes");
    expect(location.hash).toMatch(/^#\/[0-9a-f-]{36}$/);

    await user.click(await link("Meetings"));
    await focusOn("Meetings");
    history.back();
    await heading("Older");
  });

  it("opens the meeting in the address", async () => {
    const created = await app.inject({ method: "POST", url: "/api/meetings", payload: { title: "Older", transcript: "[[fake:empty]]" } });
    goTo(`#/${created.json().id}`);
    render(<App />);
    await heading("Older");
  });

  it.each(["#/abc", "#/..%2Fsecret", "#/../meetings", "#/0b7a3c1e-1111-4222-8333-444455556666"])(
    "shows the list and the error for the invalid address %s",
    async (hash) => {
      goTo(hash);
      render(<App />);
      expect((await screen.findByRole("alert")).textContent).toBe("Meeting not found.");
      await heading("Meetings");
      expect(location.hash).toBe("#/");
    },
  );

  it("says when there are no meetings and lists unreadable files", async () => {
    await writeFile(path.join(root, "broken.json"), "{");
    render(<App />);
    await screen.findByText("No saved meetings.");
    expect(screen.getByText("broken.json")).toBeTruthy();
    await user.click(await link("New meeting"));
    await heading("New meeting");
    expect(document.activeElement).toBe(transcriptBox());
  });

  it("keeps the pasted text after a visit to the list", async () => {
    goTo("#/new");
    render(<App />);
    await user.click(transcriptBox());
    await user.paste("my text");
    await user.click(await link("Meetings"));
    await user.click(await link("New meeting"));
    await heading("New meeting");
    expect(transcriptBox().value).toBe("my text");
  });

  it("warns about OpenAI and only allows analyzing valid text", async () => {
    goTo("#/new");
    render(<App />);
    expect(screen.getByText(/is sent to OpenAI through Codex CLI/)).toBeTruthy();
    expect(button("Analyze").disabled).toBe(true);
    await user.click(transcriptBox());
    await user.paste("a".repeat(179_999));
    expect(screen.queryByText(/characters/)).toBeNull();
    await user.paste("a".repeat(20_002));
    expect(button("Analyze").disabled).toBe(true);
    await user.clear(transcriptBox());
    await user.paste("😀".repeat(200_000));
    expect(screen.getByText("200,000 of 200,000 characters")).toBeTruthy();
    expect(button("Analyze").disabled).toBe(false);
    await user.paste("😀");
    expect(button("Analyze").disabled).toBe(true);
  });

  it("disables the button during the analysis and keeps the text after an error", async () => {
    await analyze("[[fake:error]] my text");
    expect(button("Analyzing…").disabled).toBe(true);
    expect((await screen.findByRole("alert", {}, { timeout: 10_000 })).textContent).toContain("Codex ended with an error");
    expect(transcriptBox().value).toBe("[[fake:error]] my text");
    expect(document.activeElement).toBe(button("Analyze"));
    await user.click(await link("Meetings"));
    await screen.findByText("No saved meetings.");
  });

  it("says on another screen that the analysis failed, and keeps the text", async () => {
    await analyze("[[fake:error]] my text");
    await user.click(await link("Meetings"));
    await user.click(await screen.findByRole("link", { name: "See what happened" }, { timeout: 10_000 }));
    await heading("New meeting");
    expect(screen.getByRole("alert").textContent).toContain("Codex ended with an error");
    expect(transcriptBox().value).toBe("[[fake:error]] my text");
  });

  describe("when leaving the form during the analysis", () => {
    let finish: () => void;

    beforeEach(async () => {
      await app.inject({ method: "POST", url: "/api/meetings", payload: { title: "Older", transcript: "[[fake:empty]]" } });
      const real = fetch;
      const gate = new Promise<void>((resolve) => (finish = resolve));
      vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
        if (init?.method === "POST") await gate;
        return real(url, init);
      });
      await analyze("[[fake:empty]] new");
      await user.click(await link("Meetings"));
      await user.click(await link(/Older/));
      await heading("Older");
    });

    it("opens the result if the user went back to the form", async () => {
      await user.click(await link("Meetings"));
      await user.click(await link("New meeting"));
      await heading("New meeting");
      expect(button("Analyzing…").disabled).toBe(true);
      finish();
      await heading(/Meeting on/);
    });

    it("notifies, without changing screens, if the user is in another meeting", async () => {
      finish();
      const result = await screen.findByRole("link", { name: /Meeting on/ }, { timeout: 10_000 });
      expect(screen.getByRole("heading", { name: "Older" })).toBeTruthy();
      await user.click(result);
      await heading(/Meeting on/);
    });
  });
});

describe("TW-02 review", () => {
  it("opens the first pending item and folds the others", async () => {
    await openSample();
    await focusOn(/Meeting on/);
    expect(screen.getByText("5 items to review")).toBeTruthy();
    expect(screen.getAllByRole("group")).toHaveLength(1);
    expect(card("Use Postgres").getByText("We will use “Postgres” in the project.")).toBeTruthy();
    expect(card("Use Postgres").queryByText(/Unconfirmed/)).toBeNull();
    expect(row("Pending Hire one more person Unconfirmed")).toBeTruthy();
    expect(row("Pending Write the migration Bia, by Friday")).toBeTruthy();

    const unconfirmed = await openItem(/Hire one more person/, "Hire one more person");
    expect(screen.getAllByRole("group")).toHaveLength(1);
    await focusOn("Hire one more person");
    expect(unconfirmed.getByText(/Unconfirmed/)).toBeTruthy();
    expect(unconfirmed.getByText("We will hire one more person.")).toBeTruthy();

    const task = await openItem(/Write the migration/, "Write the migration");
    // The deadline excerpt is the item's own, so only the owner's, which has the name, appears too.
    expect(task.getAllByText("I'll write the migration by Friday")).toHaveLength(1);
    expect(task.getByText("Bia: I'll write the migration")).toBeTruthy();
    const contract = await openItem(/Review the contract/, "Review the contract");
    expect(contract.getAllByText("not provided")).toHaveLength(2);
  });

  it("moves to the next pending item, wraps around and highlights the copy at the end", async () => {
    await openSample();
    const copy = () => button(/Copy approved/);
    expect(copy().disabled).toBe(true);
    await openItem(/Review the contract/, "Review the contract");
    await press("Approve");
    await focusOn("Who approves the budget?");
    await press("Discard");
    await focusOn("Use Postgres");
    await press("Approve");
    await heading("Hire one more person");
    await press("Discard");
    await heading("Write the migration");
    expect(screen.getByText("1 item to review")).toBeTruthy();
    expect(copy().className).not.toContain("primary");
    await press("Approve");

    await screen.findByText("All reviewed");
    expect(copy().textContent).toBe("Copy approved (3)");
    expect(copy().className).toContain("primary");
    expect(document.activeElement).toBe(copy());
    expect(screen.queryByRole("group")).toBeNull();
    expect(row("Discarded Hire one more person")).toBeTruthy();
  });

  it("edits, approves, discards and undoes, keeping the mark", async () => {
    await openSample();
    await openItem(/Hire one more person/, "Hire one more person");
    await press("Edit");
    const title = screen.getByRole("textbox", { name: "Title" });
    await user.clear(title);
    await press("Save");
    expect(screen.getByRole("alert").textContent).toContain("title");
    await user.type(title, "Hire");
    await press("Save");
    await focusOn("Hire");
    expect(card("Hire").getByText(/Unconfirmed/)).toBeTruthy();

    await press("Approve");
    await waitFor(() => row("Approved Hire Unconfirmed"));
    await openItem(/Hire/, "Hire");
    await press("Undo approval");
    await waitFor(() => card("Hire").getByRole("button", { name: "Discard" }));
    await focusOn("Hire");
    await press("Discard");
    await waitFor(() => row("Discarded Hire"));
    await openItem(/Hire/, "Hire");
    expect(card("Hire").getByText(/Unconfirmed/)).toBeTruthy();
    await press("Restore");
    await waitFor(() => card("Hire").getByRole("button", { name: "Approve" }));
  });

  it("keeps the item open with the error when saving fails", async () => {
    await openSample();
    const restore = failRequests("PATCH");
    await press("Approve");
    expect((await card("Use Postgres").findByRole("alert")).textContent).toContain("Could not reach the local server");
    expect(document.activeElement).toBe(button("Approve"));
    expect(screen.getByText("5 items to review")).toBeTruthy();
    restore();
    await press("Edit");
    await press("Cancel");
    expect(screen.queryByRole("alert")).toBeNull();
    await press("Approve");
    await waitFor(() => row("Approved Use Postgres"));
  });

  it("does not move, and still reports a failure, if the user opened another item meanwhile", async () => {
    await openSample();
    const answer = holdRequests("PATCH");
    await press("Approve");
    await openItem(/Review the contract/, "Review the contract");
    answer(false);
    expect((await screen.findByRole("alert")).textContent).toContain("“Use Postgres” was not changed.");
    await openItem(/Use Postgres/, "Use Postgres");
    await press("Approve");
    await openItem(/Review the contract/, "Review the contract");
    answer(true);
    await waitFor(() => row("Approved Use Postgres"));
    expect(card("Review the contract")).toBeTruthy();
  });

  it("keeps the edit of an item that was reopened before its approval was saved", async () => {
    await openSample();
    const answer = holdRequests("PATCH");
    const title = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Title" });
    const reopenAndEdit = async () => {
      await press("Approve");
      await openItem(/Review the contract/, "Review the contract");
      await openItem(/Use Postgres/, "Use Postgres");
      await press("Edit");
      await user.type(title(), "!");
    };
    await reopenAndEdit();
    answer(false);
    expect((await screen.findByRole("alert")).textContent).toContain("“Use Postgres” was not changed.");
    expect(title().value).toBe("Use Postgres!");

    await press("Cancel");
    await reopenAndEdit();
    answer(true);
    await screen.findByText("4 items to review");
    expect(title().value).toBe("Use Postgres!");
  });

  it("keeps a second new item that was started before the first one was saved", async () => {
    vi.stubGlobal("confirm", () => true);
    await openSample();
    const answer = holdRequests("POST");
    await press("Add item");
    await user.type(screen.getByLabelText("Title"), "First");
    await press("Add");
    await openItem(/Use Postgres/, "Use Postgres");
    await press("Add item");
    await user.type(screen.getByLabelText("Title"), "Second");
    answer(true);
    await waitFor(() => row("Pending First"));
    expect(screen.getByLabelText<HTMLInputElement>("Title").value).toBe("Second");
  });

  it("brings the first pending item into view when the meeting opens", async () => {
    const scrolled: Element[] = [];
    const prototype = Element.prototype as Partial<Element>;
    prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    try {
      await openSaved(({ items }) => items.slice(0, 3).forEach((item) => (item.status = "approved")));
      await waitFor(() => expect(scrolled).toContain(screen.getByRole("group", { name: "Review the contract" }).closest("li")));
    } finally {
      delete prototype.scrollIntoView;
    }
  });

  it("shows a field's excerpt when the item's has the same words only as part of a longer one", async () => {
    await openSaved((meeting) => {
      meeting.transcript = "Bia: the draft is due 15 January. Ana: the final one is due 5 January.";
      const task = meeting.items.find(({ type }) => type === "task")!;
      task.quote = "the draft is due 15 January";
      task.owner = { value: "Bia", source: "transcript", quote: "due 15 january" };
      task.deadline = { value: "5 January", source: "transcript", quote: "5 January" };
    });
    const task = await openItem(/Write the migration/, "Write the migration");
    const excerptOf = (label: string) => task.getByText(label).parentElement!.querySelector("q")?.textContent;
    expect(excerptOf("Deadline")).toBe("5 January");
    expect(excerptOf("Owner")).toBeUndefined(); // the same words, whole
  });

  it("highlights only the form's button while one is open in a finished review", async () => {
    await openSaved(({ items }) => items.forEach((item) => (item.status = "approved")));
    const highlighted = () =>
      [...document.querySelectorAll("main:not([hidden] *) .button.primary")].map((element) => element.textContent);
    expect(highlighted()).toEqual(["Copy approved (5)"]);
    await press("Add item");
    expect(highlighted()).toEqual(["Add"]);
    await press("Cancel");
    expect(highlighted()).toEqual(["Copy approved (5)"]);

    await openItem(/Use Postgres/, "Use Postgres");
    await press("Edit");
    expect(highlighted()).toEqual(["Save"]);
    await openItem(/Review the contract/, "Review the contract");
    expect(highlighted()).toEqual(["Copy approved (5)"]);
    await press("Edit");
    await press("Save");
    await waitFor(() => expect(highlighted()).toEqual(["Copy approved (5)"]));
  });

  it("asks before dropping an unsaved edit", async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    await openSample();
    const address = location.hash;
    await press("Edit");
    await openItem(/Review the contract/, "Review the contract"); // nothing changed yet
    expect(confirm).not.toHaveBeenCalled();

    await press("Edit");
    await user.type(screen.getByRole("textbox", { name: "Title" }), "!");
    await user.click(row(/Use Postgres/));
    await press("Add item");
    expect(confirm).toHaveBeenCalledTimes(2);
    await user.click(await link("Meetings"));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(3));
    expect(location.hash).toBe(address);
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Title" }).value).toBe("Review the contract!");

    confirm.mockReturnValue(true);
    await openItem(/Use Postgres/, "Use Postgres");
    expect(row("Pending Review the contract")).toBeTruthy();
    await user.click(await link("Meetings"));
    await heading("Meetings");
    expect(confirm).toHaveBeenCalledTimes(4);
  });

  it("keeps excerpts and marks visible while editing", async () => {
    await openSample();
    await openItem(/Hire one more person/, "Hire one more person");
    await press("Edit");
    const unconfirmed = card("Edit: Hire one more person");
    expect(unconfirmed.getByText(/Unconfirmed/)).toBeTruthy();
    expect(unconfirmed.getByText("We will hire one more person.")).toBeTruthy();

    await openItem(/Write the migration/, "Write the migration");
    await press("Edit");
    const evidenceOf = (name: string) => {
      const id = screen.getByRole("textbox", { name }).getAttribute("aria-describedby")!;
      return document.getElementById(id)!.textContent;
    };
    expect(evidenceOf("Owner")).toBe("Bia: I'll write the migration");
    expect(evidenceOf("Deadline")).toBe("I'll write the migration by Friday");

    await user.clear(screen.getByRole("textbox", { name: "Deadline" }));
    await user.type(screen.getByRole("textbox", { name: "Deadline" }), "Monday");
    await press("Save");
    await waitFor(() => card("Write the migration").getByText("entered manually"));
    await press("Edit");
    expect(evidenceOf("Deadline")).toBe("entered manually");
  });

  it("saves only the changed fields, without undoing changes made elsewhere", async () => {
    await openSample();
    await openItem(/Write the migration/, "Write the migration");
    await press("Edit");

    const { id } = (await app.inject("/api/meetings")).json().meetings[0];
    const saved = async () =>
      (await app.inject(`/api/meetings/${id}`)).json<Meeting>().items.find((item) => item.type === "task")!;
    const url = `/api/meetings/${id}/items/${(await saved()).id}`;
    await app.inject({ method: "PATCH", url, payload: { title: "New title" } });

    const deadline = screen.getByRole("textbox", { name: "Deadline" });
    await user.clear(deadline);
    await user.type(deadline, "Monday");
    await press("Save");
    await waitFor(() => card("New title").getByText("Monday"));
    expect(await saved()).toMatchObject({
      title: "New title",
      deadline: { value: "Monday", source: "manual" },
      owner: { value: "Bia", source: "transcript" },
    });

    await press("Edit");
    await press("Save"); // nothing changed
    await waitFor(() => card("New title").getByText("Monday"));
  });

  it("adds a manual item to a meeting without items, copies and reopens", async () => {
    await analyze("[[fake:empty]]");
    await screen.findByText("No decisions found.", {}, { timeout: 10_000 });
    expect(screen.getByText("No tasks found.")).toBeTruthy();
    expect(screen.getByText("No items")).toBeTruthy();
    expect(button(/Copy approved/).disabled).toBe(true);

    await press("Add item");
    expect(screen.queryByRole("textbox", { name: "Deadline" })).toBeNull();
    await user.selectOptions(screen.getByLabelText("Type"), "Task");
    await user.type(screen.getByLabelText("Title"), "Buy coffee");
    await user.type(screen.getByLabelText("Owner"), "Ana");
    await press("Add");
    await focusOn("Buy coffee");
    expect(card("Buy coffee").getByText("Added manually")).toBeTruthy();
    expect(card("Buy coffee").queryByText(/Unconfirmed/)).toBeNull();
    expect(card("Buy coffee").queryByRole("button", { name: "Show in transcript" })).toBeNull();

    await press("Approve");
    await user.click(await screen.findByRole("button", { name: "Copy approved (1)" }));
    await screen.findByText("Tickets copied.");
    const copied = await navigator.clipboard.readText();
    expect(copied).toContain("## [Task] Buy coffee");
    expect(copied).toContain("**Source:** added manually");

    await user.click(await link("Meetings"));
    await user.click(await link(/Meeting on/));
    await waitFor(() => row("Approved Buy coffee Ana"));
  });

  it("returns to the item that was open when a new item is canceled", async () => {
    await openSample();
    await press("Add item");
    expect(document.activeElement).toBe(screen.getByLabelText("Type"));
    expect(screen.queryByRole("group", { name: "Use Postgres" })).toBeNull();
    await press("Cancel");
    expect(document.activeElement).toBe(button("Add item"));
    expect(card("Use Postgres")).toBeTruthy();
  });

  it("shows the Markdown when the copy is denied", async () => {
    await openSample();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));
    await press("Approve");
    await user.click(await screen.findByRole("button", { name: "Copy approved (1)" }));
    const box = await screen.findByLabelText<HTMLTextAreaElement>("Tickets in Markdown");
    expect(box.value).toContain("## [Decision] Use Postgres");
    expect(box.value).toContain("> We will use “Postgres” in the project.");
  });
});

describe("TW-03 transcript", () => {
  const panel = () => screen.getByRole("complementary", { name: "Transcript" });
  const highlighted = () => panel().querySelector("mark")?.textContent;

  it("shows the excerpt in the transcript, follows the review and returns the focus", async () => {
    await openSample();
    await press("Show in transcript");
    expect(highlighted()).toBe("We will use “Postgres” in the project.");
    expect(panel().textContent).toContain("Bia: not sure, I'll check later.");
    await focusOn("Transcript");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(document.activeElement).toBe(button("Show in transcript"));

    await press("Show in transcript");
    await press("Approve");
    await heading("Hire one more person");
    expect(highlighted()).toBeUndefined(); // unconfirmed
    expect(screen.queryByRole("button", { name: "Show in transcript" })).toBeNull();
    await press("Approve");
    await focusOn("Write the migration");
    expect(highlighted()).toBe("I'll write the migration by Friday");
    await press("Close"); // the button that opened it is gone
    await focusOn("Write the migration");
  });

  it("opens the whole transcript from the top", async () => {
    await openSample();
    await press("Transcript");
    expect(highlighted()).toBeUndefined();
    expect(within(panel()).getByRole("region").textContent).toBe(pasted(sample));
    await press("Close");
    expect(document.activeElement).toBe(button("Transcript"));
  });

  describe("on a narrow screen", () => {
    beforeEach(() => {
      vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    });

    it("blocks the list while the transcript covers it", async () => {
      await openSample();
      const list = screen.getByRole("main");
      expect(list.hasAttribute("inert")).toBe(false);
      await press("Transcript");
      expect(list.hasAttribute("inert")).toBe(true);
      await press("Close");
      expect(list.hasAttribute("inert")).toBe(false);
    });

    it("blocks the notice of an analysis that ends while the transcript is open", async () => {
      await app.inject({ method: "POST", url: "/api/meetings", payload: { title: "Older", transcript: "[[fake:empty]]" } });
      const answer = holdRequests("POST");
      await analyze("[[fake:empty]] new");
      await user.click(await link("Meetings"));
      await user.click(await link(/Older/));
      await heading("Older");
      await press("Transcript");
      answer(true);
      const result = await screen.findByRole("link", { name: /Meeting on/ }, { timeout: 10_000 });
      // jsdom does not implement inert, so this checks what the browser would leave out of the Tab order.
      expect(result.closest("[inert]")).not.toBeNull();
      await press("Close");
      expect(result.closest("[inert]")).toBeNull();
    });
  });
});

describe("TW-04 rename", () => {
  it("renames with Enter, Save and Esc, and refuses an empty title", async () => {
    await openSample();
    await press("Rename");
    const field = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Meeting title" });
    expect(document.activeElement).toBe(field());
    await user.clear(field());
    await user.type(field(), "Kickoff{Enter}");
    await focusOn("Kickoff");
    expect(document.title).toBe("Kickoff · Meeting Notes");

    await press("Rename");
    await user.clear(field());
    await press("Save");
    expect(screen.getByRole("alert").textContent).toBe("The meeting title cannot be empty.");
    await user.type(field(), "Ignored{Escape}");
    await focusOn("Kickoff");

    await press("Rename");
    await user.type(field(), " review");
    await press("Save");
    await focusOn("Kickoff review");
    await user.click(await link("Meetings"));
    expect(await link(/Kickoff review/)).toBeTruthy();
  });

  it("asks before leaving with an unsaved title, also with an unsaved item edit", async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    await openSample();
    await press("Rename");
    await user.click(await link("Meetings")); // nothing changed yet
    await heading("Meetings");
    expect(confirm).not.toHaveBeenCalled();

    await user.click(await link(/Meeting on/));
    await heading(/Meeting on/);
    await press("Rename");
    await user.type(screen.getByRole("textbox", { name: "Meeting title" }), "!");
    await press("Edit");
    await user.type(screen.getByRole("textbox", { name: "Title" }), "?");
    await user.click(card("Edit: Use Postgres").getByRole("button", { name: "Cancel" })); // the title is still unsaved
    await user.click(await link("Meetings"));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("textbox", { name: "Meeting title" })).toBeTruthy();
  });

  it("cancels with Esc from the Save and Cancel buttons", async () => {
    await openSample();
    for (const tabs of [1, 2]) {
      await press("Rename");
      await user.type(screen.getByRole("textbox", { name: "Meeting title" }), "!");
      for (let i = 0; i < tabs; i++) await user.tab();
      expect(document.activeElement).toBe(button(tabs === 1 ? "Save" : "Cancel"));
      await user.keyboard("{Escape}");
      await focusOn(/Meeting on/);
      expect(screen.queryByRole("textbox", { name: "Meeting title" })).toBeNull();
    }
  });

  it("leaves another meeting's title alone when a rename is answered after the user opened it", async () => {
    vi.stubGlobal("confirm", () => true);
    const created = await app.inject({ method: "POST", url: "/api/meetings", payload: { title: "Alpha", transcript: "[[fake:empty]]" } });
    const alpha = created.json<Meeting>();
    await app.inject({ method: "POST", url: "/api/meetings", payload: { title: "Beta", transcript: "[[fake:empty]]" } });
    render(<App />);
    await user.click(await link(/Alpha/));
    await heading("Alpha");
    await press("Rename");
    await user.type(screen.getByRole("textbox", { name: "Meeting title" }), " renamed");
    const answer = holdRequests("PATCH");
    await press("Save");
    await user.click(await link("Meetings"));
    await user.click(await link(/Beta/));
    const betaHash = location.hash;
    await heading("Beta");

    answer(true);
    await waitFor(async () => expect((await app.inject(`/api/meetings/${alpha.id}`)).json().title).toBe("Alpha renamed"));
    await new Promise((resolve) => setTimeout(resolve, 50)); // lets the app handle the answer
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Beta");
    expect(document.title).toBe("Beta · Meeting Notes");
    expect(location.hash).toBe(betaHash);
  });
});

describe("TW-05 delete", () => {
  it("deletes after confirming, and back does not return to it", async () => {
    await app.inject({ method: "POST", url: "/api/meetings", payload: { title: "Older", transcript: "[[fake:empty]]" } });
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    render(<App />);
    await user.click(await link(/Older/));
    await heading("Older");
    await press("Delete");
    expect(confirm.mock.calls[0]).toEqual([
      "Delete “Older”?\n\nThe file is deleted for good. What was already sent to OpenAI is not.",
    ]);
    expect(screen.getByRole("heading", { name: "Older" })).toBeTruthy();

    confirm.mockReturnValue(true);
    await press("Delete");
    await screen.findByText("“Older” was deleted.");
    await focusOn("Meetings");
    expect(screen.getByText("No saved meetings.")).toBeTruthy();
    expect((await app.inject("/api/meetings")).json().meetings).toEqual([]);
    expect(location.hash).toBe("#/");
  });

  it("keeps the meeting open with the error when deleting fails", async () => {
    vi.stubGlobal("confirm", () => true);
    await openSample();
    failRequests("DELETE");
    await press("Delete");
    expect((await screen.findByRole("alert")).textContent).toBe(
      "The meeting was not deleted. Could not reach the local server. Check that the app is running.",
    );
    expect(button("Delete").disabled).toBe(false);
    await waitFor(() => expect(document.activeElement).toBe(button("Delete")));
    await heading(/Meeting on/);
  });

  it("does not return to a meeting deleted after it was visited more than once", async () => {
    await app.inject({ method: "POST", url: "/api/meetings", payload: { title: "Older", transcript: "[[fake:empty]]" } });
    vi.stubGlobal("confirm", () => true);
    render(<App />);
    await user.click(await link(/Older/));
    await heading("Older");
    await user.click(await link("Meetings"));
    await user.click(await link(/Older/));
    await heading("Older");
    await press("Delete");
    await screen.findByText("“Older” was deleted.");

    const popped = new Promise((resolve) => addEventListener("popstate", resolve, { once: true }));
    history.back(); // the list entry, which the deletion replaced
    await popped;
    const arrived = new Promise((resolve) => addEventListener("hashchange", resolve, { once: true }));
    history.back(); // the first visit to the deleted meeting
    await arrived;
    expect(location.hash).toBe("#/");
    await focusOn("Meetings");
    expect(screen.getByText("“Older” was deleted.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the meeting the user opened when a deletion is answered later", async () => {
    const confirm = vi.fn(() => true);
    vi.stubGlobal("confirm", confirm);
    await app.inject({ method: "POST", url: "/api/meetings", payload: { title: "Alpha", transcript: "[[fake:empty]]" } });
    await app.inject({ method: "POST", url: "/api/meetings", payload: { title: "Beta", transcript: "[[fake:empty]]" } });
    render(<App />);
    await user.click(await link(/Alpha/));
    await heading("Alpha");
    const answer = holdRequests("DELETE");
    await press("Delete");
    await user.click(await link("Meetings"));
    await user.click(await link(/Beta/));
    const betaHash = location.hash;
    await heading("Beta");
    await press("Rename");
    await user.type(screen.getByRole("textbox", { name: "Meeting title" }), "!");

    answer(true);
    await screen.findByText("“Alpha” was deleted.");
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Meeting title" }).value).toBe("Beta!");
    expect(location.hash).toBe(betaHash);
    expect(confirm).toHaveBeenCalledTimes(1); // only the deletion asked

    await user.click(await link("Meetings"));
    await heading("Meetings");
    expect(confirm).toHaveBeenCalledTimes(2); // the unsaved title still asks
    expect(screen.queryByRole("link", { name: /Alpha/ })).toBeNull();
  });

  it("still asks about unsaved changes when a deletion is answered during a pending address change", async () => {
    const confirm = vi.fn(() => true);
    vi.stubGlobal("confirm", confirm);
    await app.inject({ method: "POST", url: "/api/meetings", payload: { title: "Alpha", transcript: "[[fake:empty]]" } });
    await app.inject({ method: "POST", url: "/api/meetings", payload: { title: "Beta", transcript: "[[fake:empty]]" } });
    // Registered before the app, so it can hold a hashchange back until the deletion is answered.
    let holding = false;
    const held: Event[] = [];
    const hold = (event: Event) => {
      if (!holding) return;
      event.stopImmediatePropagation();
      held.push(event);
    };
    addEventListener("hashchange", hold);
    try {
      render(<App />);
      await user.click(await link(/Alpha/));
      await heading("Alpha");
      const alphaHash = location.hash;
      const answer = holdRequests("DELETE");
      await press("Delete");
      await user.click(await link("Meetings"));
      await user.click(await link(/Beta/));
      const betaHash = location.hash;
      await heading("Beta");
      await press("Rename");
      await user.type(screen.getByRole("textbox", { name: "Meeting title" }), "!");

      holding = true;
      location.hash = alphaHash; // back to the meeting being deleted, not yet handled
      await waitFor(() => expect(held).toHaveLength(1));
      answer(true);
      await screen.findByText("“Alpha” was deleted.");
      expect(location.hash).toBe(alphaHash);
      expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Meeting title" }).value).toBe("Beta!");

      holding = false;
      confirm.mockReturnValue(false);
      dispatchEvent(new HashChangeEvent("hashchange"));
      expect(confirm).toHaveBeenLastCalledWith("Discard your unsaved changes?");
      expect(location.hash).toBe(betaHash);
      expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Meeting title" }).value).toBe("Beta!");
    } finally {
      removeEventListener("hashchange", hold);
    }
  });
});
