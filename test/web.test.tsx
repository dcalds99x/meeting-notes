// @vitest-environment jsdom
// The interface runs against the real API code, with the fake Codex behind it.
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { FastifyInstance } from "fastify";
import { mkdtemp, readFile, rm } from "node:fs/promises";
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
const card = (name: string) => within(screen.getByRole("group", { name }));
const transcriptBox = () => screen.getByLabelText<HTMLTextAreaElement>("Transcript");

async function analyze(text: string) {
  render(<App />);
  await user.click(transcriptBox());
  await user.paste(text);
  await user.click(button("Analyze"));
}

async function openSample() {
  await analyze(sample);
  await screen.findByRole("heading", { name: "Decisions" }, { timeout: 10_000 });
}

describe("TW-01 interface", () => {
  it("warns about OpenAI and only allows analyzing valid text", async () => {
    render(<App />);
    expect(screen.getByText(/is sent to OpenAI through Codex CLI/)).toBeTruthy();
    expect(button("Analyze").disabled).toBe(true);
    await user.click(transcriptBox());
    await user.paste("a".repeat(200_001));
    expect(button("Analyze").disabled).toBe(true);
    await user.clear(transcriptBox());
    await user.paste("😀".repeat(200_000));
    expect(screen.getByText("200,000 of 200,000 characters")).toBeTruthy();
    expect(button("Analyze").disabled).toBe(false);
    await user.paste("😀");
    expect(button("Analyze").disabled).toBe(true);
  });

  it("shows groups, excerpts and marks", async () => {
    await openSample();
    for (const name of ["Decisions", "Tasks", "Open questions"]) {
      expect(screen.getByRole("heading", { name })).toBeTruthy();
    }
    expect(card("Use Postgres").queryByText("unconfirmed")).toBeNull();
    expect(card("Use Postgres").getByText("We will use “Postgres” in the project.")).toBeTruthy();
    expect(card("Hire one more person").getByText("unconfirmed")).toBeTruthy();
    expect(card("Hire one more person").getByText("We will hire one more person.")).toBeTruthy();
    expect(card("Write the migration").getByText("Bia: I'll write the migration")).toBeTruthy();
    expect(card("Write the migration").getAllByText("I'll write the migration by Friday")).toHaveLength(2);
    expect(card("Review the contract").getAllByText("not provided")).toHaveLength(2);
  });

  it("edits, approves, discards and undoes, keeping the mark", async () => {
    await openSample();
    await user.click(card("Hire one more person").getByRole("button", { name: "Edit" }));
    const title = screen.getByRole("textbox", { name: "Title" });
    await user.clear(title);
    await user.click(button("Save"));
    expect(screen.getByRole("alert").textContent).toContain("title");
    await user.type(title, "Hire");
    await user.click(button("Save"));
    await waitFor(() => card("Hire").getByText("unconfirmed"));

    await user.click(card("Hire").getByRole("button", { name: "Approve" }));
    await waitFor(() => card("Hire").getByText("Approved"));
    expect(card("Hire").getByText("unconfirmed")).toBeTruthy();
    await user.click(card("Hire").getByRole("button", { name: "Undo approval" }));
    await waitFor(() => card("Hire").getByText("Pending"));
    await user.click(card("Hire").getByRole("button", { name: "Discard" }));
    await waitFor(() => card("Hire").getByText("Discarded"));
    await user.click(card("Hire").getByRole("button", { name: "Restore" }));
    await waitFor(() => card("Hire").getByText("Pending"));

    await user.click(card("Write the migration").getByRole("button", { name: "Edit" }));
    const deadline = screen.getByRole("textbox", { name: "Deadline" });
    await user.clear(deadline);
    await user.type(deadline, "Monday");
    await user.click(button("Save"));
    await waitFor(() => expect(card("Write the migration").getAllByText("entered manually")).toHaveLength(1));
  });

  it("keeps excerpts and marks visible while editing", async () => {
    await openSample();
    await user.click(card("Hire one more person").getByRole("button", { name: "Edit" }));
    const unconfirmed = card("Edit: Hire one more person");
    expect(unconfirmed.getByText("unconfirmed")).toBeTruthy();
    expect(unconfirmed.getByText("Pending")).toBeTruthy();
    expect(unconfirmed.getByText("We will hire one more person.")).toBeTruthy();

    await user.click(card("Write the migration").getByRole("button", { name: "Edit" }));
    const task = card("Edit: Write the migration");
    const evidenceOf = (name: string) => {
      const id = task.getByRole("textbox", { name }).getAttribute("aria-describedby")!;
      return document.getElementById(id)!.textContent;
    };
    expect(evidenceOf("Owner")).toBe("Bia: I'll write the migration");
    expect(evidenceOf("Deadline")).toBe("I'll write the migration by Friday");
    expect(task.getByText("Original excerpt")).toBeTruthy();

    await user.clear(task.getByRole("textbox", { name: "Deadline" }));
    await user.type(task.getByRole("textbox", { name: "Deadline" }), "Monday");
    await user.click(task.getByRole("button", { name: "Save" }));
    await waitFor(() => card("Write the migration").getByText("entered manually"));
    await user.click(card("Write the migration").getByRole("button", { name: "Edit" }));
    expect(evidenceOf("Deadline")).toBe("entered manually");
  });

  it("saves only the changed fields, without undoing changes made elsewhere", async () => {
    await openSample();
    await user.click(card("Write the migration").getByRole("button", { name: "Edit" }));

    const { id } = (await app.inject("/api/meetings")).json().meetings[0];
    const saved = async () =>
      (await app.inject(`/api/meetings/${id}`)).json<Meeting>().items.find((item) => item.type === "task")!;
    const url = `/api/meetings/${id}/items/${(await saved()).id}`;
    await app.inject({ method: "PATCH", url, payload: { title: "New title" } });

    const deadline = screen.getByRole("textbox", { name: "Deadline" });
    await user.clear(deadline);
    await user.type(deadline, "Monday");
    await user.click(button("Save"));
    await waitFor(() => card("New title").getByText("Monday"));
    expect(await saved()).toMatchObject({
      title: "New title",
      deadline: { value: "Monday", source: "manual" },
      owner: { value: "Bia", source: "transcript" },
    });

    await user.click(card("New title").getByRole("button", { name: "Edit" }));
    await user.click(button("Save")); // nothing changed
    await waitFor(() => card("New title").getByText("Monday"));
  });

  it("adds a manual item to a meeting without items, copies and reopens", async () => {
    await analyze("[[fake:empty]]");
    await screen.findByText("No decisions found.", {}, { timeout: 10_000 });
    expect(screen.getByText("No tasks found.")).toBeTruthy();
    expect(button(/Copy approved/).disabled).toBe(true);

    await user.click(button("Add item"));
    expect(screen.queryByRole("textbox", { name: "Deadline" })).toBeNull();
    await user.selectOptions(screen.getByLabelText("Type"), "Task");
    await user.type(within(screen.getByRole("region", { name: "New item" })).getByLabelText("Title"), "Buy coffee");
    await user.type(screen.getByLabelText("Owner"), "Ana");
    await user.click(button("Add"));
    await waitFor(() => card("Buy coffee").getByText("added manually"));
    expect(card("Buy coffee").queryByText("unconfirmed")).toBeNull();
    expect(card("Buy coffee").queryByText("Original excerpt")).toBeNull();

    await user.click(card("Buy coffee").getByRole("button", { name: "Approve" }));
    await user.click(await screen.findByRole("button", { name: "Copy approved (1)" }));
    await screen.findByText("Tickets copied.");
    const copied = await navigator.clipboard.readText();
    expect(copied).toContain("## [Task] Buy coffee");
    expect(copied).toContain("**Source:** added manually");

    await user.click(button("New meeting"));
    await user.click(await screen.findByRole("button", { name: /Meeting on/ }));
    await waitFor(() => card("Buy coffee").getByText("Approved"));
  });

  it("keeps the keyboard focus after the analysis and when the new item closes", async () => {
    await analyze("[[fake:empty]]");
    const title = await screen.findByRole("heading", { name: /Meeting on/ }, { timeout: 10_000 });
    expect(document.activeElement).toBe(title);

    await user.click(button("Add item"));
    await user.click(button("Cancel"));
    expect(document.activeElement).toBe(button("Add item"));

    await user.keyboard("{Enter}");
    await user.type(within(screen.getByRole("region", { name: "New item" })).getByLabelText("Title"), "Item{Enter}");
    await waitFor(() => card("Item").getByText("added manually"));
    expect(document.activeElement).toBe(button("Add item"));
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
      await user.click(await screen.findByRole("button", { name: /Older/ }));
      await screen.findByRole("heading", { name: "Older" });
    });

    it("opens the result if the user went back to the form", async () => {
      await user.click(button("New meeting"));
      expect(button("Analyzing…").disabled).toBe(true);
      finish();
      await screen.findByRole("heading", { name: /Meeting on/ }, { timeout: 10_000 });
    });

    it("notifies, without changing screens, if the user is in another meeting", async () => {
      finish();
      await screen.findByText(/Analysis finished. “Meeting on .*” is in Saved meetings/, {}, { timeout: 10_000 });
      expect(screen.getByRole("heading", { name: "Older" })).toBeTruthy();
      await screen.findByRole("button", { name: /Meeting on/ });
    });
  });

  it("shows the Markdown when the copy is denied", async () => {
    await openSample();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));
    await user.click(card("Use Postgres").getByRole("button", { name: "Approve" }));
    await user.click(await screen.findByRole("button", { name: "Copy approved (1)" }));
    const box = await screen.findByLabelText<HTMLTextAreaElement>("Tickets in Markdown");
    expect(box.value).toContain("## [Decision] Use Postgres");
    expect(box.value).toContain("> We will use “Postgres” in the project.");
  });

  it("disables the button during the analysis and keeps the text after an error", async () => {
    await analyze("[[fake:error]] my text");
    expect(button("Analyzing…").disabled).toBe(true);
    expect((await screen.findByRole("alert", {}, { timeout: 10_000 })).textContent).toContain("Codex ended with an error");
    expect(transcriptBox().value).toBe("[[fake:error]] my text");
    expect(screen.getByText("No saved meetings.")).toBeTruthy();
    expect(document.activeElement).toBe(button("Analyze"));
  });
});
