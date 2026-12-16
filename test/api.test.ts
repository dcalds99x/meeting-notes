import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp, HOST } from "../src/server/app";
import { resolveCodex } from "../src/server/codex";
import { withLock } from "../src/server/lock";
import { MeetingStore } from "../src/server/store";
import type { Item, ItemType, Meeting } from "../src/shared/types";

const fakeCodex = path.resolve("test/fake-codex.mjs");
const sample = await readFile("test/sample.txt", "utf8");

let root: string;
let dataDir: string;
let app: FastifyInstance;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "meeting-notes-test-"));
  dataDir = path.join(root, "data");
  vi.stubEnv("CODEX_BIN", fakeCodex);
  vi.stubEnv("FAKE_CODEX_LOG", path.join(root, "codex.log"));
  app = buildApp({ dataDir });
});

afterEach(async () => {
  await app.close();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true, maxRetries: 5 });
});

const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload });
const patch = (meeting: Meeting, item: Item, payload: object) =>
  app.inject({ method: "PATCH", url: `/api/meetings/${meeting.id}/items/${item.id}`, payload });
const get = async (id: string) => (await app.inject(`/api/meetings/${id}`)).json<Meeting>();
const analyze = async (transcript = sample) => {
  const response = await post("/api/meetings", { transcript });
  expect(response.statusCode).toBe(201);
  return response.json<Meeting>();
};
const byTitle = (meeting: Meeting, title: string) => meeting.items.find((item) => item.title === title)!;
const savedFiles = async () => (existsSync(dataDir) ? readdir(dataDir) : []);

describe("TI-01 analysis", () => {
  it("checks the items, saves and reopens after a restart", async () => {
    const meeting = await analyze();

    expect(byTitle(meeting, "Use Postgres")).toMatchObject({
      confirmed: true,
      quote: "We will use “Postgres” in the project.", // the AI sent another case, spacing and quote marks
    });
    expect(byTitle(meeting, "Hire one more person")).toMatchObject({
      confirmed: false,
      quote: "We will hire one more person.",
    });
    expect(byTitle(meeting, "Write the migration")).toMatchObject({
      confirmed: true,
      owner: { value: "Bia", source: "transcript" },
      deadline: { value: "by Friday", source: "transcript" },
    });
    expect(byTitle(meeting, "Review the contract")).toMatchObject({ owner: null, deadline: null });
    expect(meeting.items.every((item) => item.status === "pending" && item.origin === "ai")).toBe(true);
    expect(meeting.title).toMatch(/^Meeting on /);
    expect(await savedFiles()).toEqual([`${meeting.id}.json`]);

    await patch(meeting, meeting.items[0]!, { status: "approved" });
    await app.close();
    app = buildApp({ dataDir });
    const list = (await app.inject("/api/meetings")).json();
    expect(list.meetings).toEqual([{ id: meeting.id, title: meeting.title, createdAt: meeting.createdAt }]);
    const reopened = await get(meeting.id);
    expect(reopened.transcript).toBe(sample);
    expect(reopened.items[0]!.status).toBe("approved");
  });

  it("sends the transcript only through stdin, without tools, and deletes the temporary folder", async () => {
    await analyze();
    const call = JSON.parse(await readFile(path.join(root, "codex.log"), "utf8"));
    expect(call.prompt).toContain(sample);
    expect(call.args.join(" ")).not.toContain("Postgres");
    expect(call.args).toEqual(expect.arrayContaining(["--ephemeral", "read-only", "shell_tool"]));
    expect(existsSync(call.cwd)).toBe(false);
  });

  it("lists the most recent first", async () => {
    const first = await analyze("[[fake:empty]] a");
    const second = await analyze("[[fake:empty]] b");
    const { meetings } = (await app.inject("/api/meetings")).json();
    expect(meetings.map((m: Meeting) => m.id)).toEqual([second.id, first.id]);
  });
});

describe("TI-02 limits and Codex failures", () => {
  it.each([
    [" \n ", "transcript_empty"],
    ["a".repeat(200_001), "transcript_too_long"],
    ["😀".repeat(200_001), "transcript_too_long"],
  ])("refuses the text without calling Codex (%#)", async (transcript, code) => {
    expect((await post("/api/meetings", { transcript })).json().code).toBe(code);
    expect(existsSync(path.join(root, "codex.log"))).toBe(false);
  });

  it.each(["é", "😀"])("accepts the maximum length with %s", async (character) => {
    await analyze("[[fake:empty]]" + character.repeat(200_000 - 14));
  });

  it.each([
    ["error", "codex_failed"],
    ["login", "codex_not_logged_in"],
    ["invalid", "codex_invalid_output"],
  ])("reports the %s failure and does not save", async (marker, code) => {
    const response = await post("/api/meetings", { transcript: `secret [[fake:${marker}]]` });
    expect(response.statusCode).toBe(502);
    expect(response.json().code).toBe(code);
    expect(response.json().message).not.toContain("secret");
    expect(await savedFiles()).toEqual([]);
  });

  it("reports that Codex was not found", async () => {
    vi.stubEnv("CODEX_BIN", path.join(root, "missing.js"));
    expect((await post("/api/meetings", { transcript: sample })).json().code).toBe("codex_not_found");
  });

  it("accepts a relative CODEX_BIN path", async () => {
    vi.stubEnv("CODEX_BIN", path.join("test", "fake-codex.mjs"));
    expect(resolveCodex()).toEqual({ file: process.execPath, args: [fakeCodex] });
    await analyze();
  });

  it("does not mistake a Codex that cannot start for a missing login", async () => {
    const broken = path.join(root, "broken.mjs");
    await writeFile(broken, 'import "./missing.mjs";');
    vi.stubEnv("CODEX_BIN", broken);
    const response = await post("/api/meetings", { transcript: sample });
    expect(response.json().code).toBe("codex_failed");
    expect(response.json().message).toContain("could not be started");
  });

  it("stops the whole process tree on timeout", async () => {
    const pidFile = path.join(root, "pid");
    vi.stubEnv("FAKE_CODEX_PID_FILE", pidFile);
    await app.close();
    app = buildApp({ dataDir, codexTimeoutMs: 2_000 });
    const response = await post("/api/meetings", { transcript: "[[fake:timeout]]" });
    expect(response.json().code).toBe("codex_timeout");
    expect(await savedFiles()).toEqual([]);
    const pid = Number(await readFile(pidFile, "utf8"));
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), 5_000);
  });

  it.runIf(process.platform === "win32")("finds the package script next to codex.cmd", async () => {
    const script = path.join(root, "node_modules", "@openai", "codex", "bin", "codex.js");
    await mkdir(path.dirname(script), { recursive: true });
    await writeFile(script, "");
    await writeFile(path.join(root, "codex.cmd"), "");
    expect(resolveCodex({ PATH: `C:\\missing;${root}` })).toEqual({ file: process.execPath, args: [script] });
    expect(() => resolveCodex({ PATH: "C:\\missing" })).toThrow(/was not found/);
    expect(resolveCodex({ CODEX_BIN: path.join(root, "codex.cmd") })).toEqual({ file: process.execPath, args: [script] });
  });

  it.runIf(process.platform === "win32").each([
    ["other.cmd", "codex_unsupported"],
    ["codex.cmd", "codex_unsupported"], // without the npm package next to it
    ["codex.ps1", "codex_unsupported"],
    ["codex.exe", "codex_failed"], // not a real executable, so starting it fails
  ])("reports a Codex error when CODEX_BIN is %s and cannot run", async (name, code) => {
    await writeFile(path.join(root, name), "@exit /b 0");
    vi.stubEnv("CODEX_BIN", path.join(root, name));
    const response = await post("/api/meetings", { transcript: sample });
    expect(response.statusCode).toBe(502);
    expect(response.json().code).toBe(code);
    expect(await savedFiles()).toEqual([]);
  });
});

describe("TI-03 review", () => {
  it("never confirms an item on edit or approval, and allows undoing", async () => {
    const meeting = await analyze();
    const item = byTitle(meeting, "Hire one more person");
    await patch(meeting, item, { title: "We will use “Postgres”", description: "new" });
    for (const status of ["approved", "pending", "discarded", "pending", "approved"]) {
      expect((await patch(meeting, item, { status })).statusCode).toBe(200);
      const saved = (await get(meeting.id)).items.find(({ id }) => id === item.id)!;
      expect(saved).toMatchObject({ status, confirmed: false, quote: item.quote, title: "We will use “Postgres”" });
    }
  });

  it("marks only the changed value as manual", async () => {
    const meeting = await analyze();
    const item = byTitle(meeting, "Write the migration");
    await patch(meeting, item, { owner: "Bia", deadline: "by Monday" });
    expect(byTitle(await get(meeting.id), item.title)).toMatchObject({
      owner: item.owner,
      deadline: { value: "by Monday", source: "manual", quote: null },
    });
    await patch(meeting, item, { owner: " ", deadline: null });
    expect(byTitle(await get(meeting.id), item.title)).toMatchObject({ owner: null, deadline: null });
  });

  it("refuses forbidden fields, invalid values and an empty title", async () => {
    const meeting = await analyze();
    const task = byTitle(meeting, "Write the migration");
    for (const body of [{ confirmed: true }, { quote: "x" }, { origin: "manual" }, { type: "task" }, { status: "x" }, { title: 1 }, {}]) {
      expect((await patch(meeting, task, body)).json().code).toBe("invalid_request");
    }
    expect((await patch(meeting, task, { title: "  " })).json().code).toBe("title_empty");
    const decision = byTitle(meeting, "Use Postgres");
    expect((await patch(meeting, decision, { owner: "Ana" })).json().code).toBe("task_only_field");
    expect((await patch(meeting, { ...task, id: randomUUID() }, { title: "x" })).json().code).toBe("item_not_found");
    expect(await get(meeting.id)).toEqual(meeting);
  });

  it("keeps simultaneous changes", async () => {
    const meeting = await analyze();
    await Promise.all([
      ...meeting.items.map((item) => patch(meeting, item, { status: "approved" })),
      ...meeting.items.map((item) => patch(meeting, item, { description: `d-${item.id}` })),
      post(`/api/meetings/${meeting.id}/items`, { type: "decision", title: "Manual" }),
    ]);
    const saved = await get(meeting.id);
    expect(saved.items).toHaveLength(meeting.items.length + 1);
    for (const { id } of meeting.items) {
      expect(saved.items.find((item) => item.id === id)).toMatchObject({ status: "approved", description: `d-${id}` });
    }
    expect(await savedFiles()).toEqual([`${meeting.id}.json`]);
  });

  it("keeps simultaneous changes from two servers on the same folder", async () => {
    const meeting = await analyze();
    const other = buildApp({ dataDir: path.join(root, "x", "..", "data") });
    try {
      const url = `/api/meetings/${meeting.id}/items/${meeting.items[0]!.id}`;
      for (let round = 0; round < 10; round++) {
        const changes = { title: `t${round}`, description: `d${round}` };
        const responses = await Promise.all([
          app.inject({ method: "PATCH", url, payload: { title: changes.title } }),
          other.inject({ method: "PATCH", url, payload: { description: changes.description } }),
        ]);
        expect(responses.map((response) => response.statusCode)).toEqual([200, 200]);
        expect((await get(meeting.id)).items[0]).toMatchObject(changes);
      }
    } finally {
      await other.close();
    }
  });
});

describe("TI-04 files and access", () => {
  it("lists unreadable files without changing them", async () => {
    const meeting = await analyze();
    const broken = `${randomUUID()}.json`;
    const wrongShape = `${randomUUID()}.json`;
    await writeFile(path.join(dataDir, broken), "{ broken");
    await writeFile(path.join(dataDir, wrongShape), JSON.stringify({ ...meeting, items: null }));
    const list = (await app.inject("/api/meetings")).json();
    expect(list.meetings).toHaveLength(1);
    expect(list.unreadable.sort()).toEqual([broken, wrongShape].sort());

    const id = broken.replace(".json", "");
    expect((await app.inject(`/api/meetings/${id}`)).json().code).toBe("meeting_unreadable");
    expect((await post(`/api/meetings/${id}/items`, { type: "task", title: "x" })).statusCode).toBe(422);
    expect(await readFile(path.join(dataDir, broken), "utf8")).toBe("{ broken");
  });

  it("treats a file with inconsistent data as unreadable, without changing it", async () => {
    const meeting = await analyze();
    await post(`/api/meetings/${meeting.id}/items`, { type: "task", title: "Manual", owner: "Ana" });
    const valid = await get(meeting.id);
    const decision = valid.items.findIndex((item) => item.type === "decision");
    const task = valid.items.findIndex((item) => item.title === "Write the migration");
    const manual = valid.items.findIndex((item) => item.origin === "manual");
    const owner = valid.items[task]!.owner!;
    const changes: ((data: Meeting) => void)[] = [
      ({ items }) => (items[1]!.id = items[0]!.id),
      (data) => (data.title = " "),
      ({ items }) => (items[0]!.title = " "),
      ({ items }) => (items[decision]!.owner = owner),
      ({ items }) => Object.assign(items[task]!, { quote: null, confirmed: null }),
      ({ items }) => (items[task]!.quote = " "),
      ({ items }) => (items[task]!.owner = { ...owner, quote: null }),
      ({ items }) => (items[task]!.owner = { ...owner, source: "manual" }),
      ({ items }) => (items[task]!.owner = { ...owner, value: "" }),
      ({ items }) => Object.assign(items[manual]!, { quote: "x", confirmed: true }),
      ({ items }) => (items[manual]!.owner = owner),
    ];
    const files = new Map<string, string>();
    for (const change of changes) {
      const data = { ...structuredClone(valid), id: randomUUID() };
      change(data);
      files.set(`${data.id}.json`, JSON.stringify(data));
    }
    for (const [name, content] of files) await writeFile(path.join(dataDir, name), content);

    const list = (await app.inject("/api/meetings")).json();
    expect(list.meetings.map(({ id }: Meeting) => id)).toEqual([meeting.id]);
    expect(list.unreadable.sort()).toEqual([...files.keys()].sort());
    for (const [name, content] of files) {
      const url = `/api/meetings/${name.replace(".json", "")}`;
      expect((await app.inject(url)).json().code).toBe("meeting_unreadable");
      const payload = { title: "x" };
      expect((await app.inject({ method: "PATCH", url: `${url}/items/${valid.items[0]!.id}`, payload })).statusCode).toBe(422);
      expect(await readFile(path.join(dataDir, name), "utf8")).toBe(content);
    }
  });

  it("refuses ids that are not UUIDs", async () => {
    await writeFile(path.join(root, "secret.json"), "{}");
    for (const id of ["abc", "..%2Fsecret", "..%5Csecret", randomUUID()]) {
      expect((await app.inject(`/api/meetings/${id}`)).statusCode).toBe(404);
    }
  });

  it("refuses Host and Origin from another address", async () => {
    const request = (headers: Record<string, string>) => app.inject({ url: "/api/meetings", headers });
    expect((await request({ host: "evil.com" })).statusCode).toBe(403);
    expect((await request({ host: "127.0.0.1.evil.com" })).statusCode).toBe(403);
    expect((await request({ host: "127.0.0.1:4517", origin: "http://evil.com" })).statusCode).toBe(403);
    expect((await request({ host: "127.0.0.1:4517", origin: "http://127.0.0.1:3000" })).statusCode).toBe(403);
    expect((await request({ host: "127.0.0.1:4517", origin: "null" })).statusCode).toBe(403);
    expect((await request({ host: "127.0.0.1:4517", origin: "http://127.0.0.1:4517" })).statusCode).toBe(200);
  });

  it("listens only on 127.0.0.1", async () => {
    await app.listen({ host: HOST, port: 0 });
    expect((app.addresses() as AddressInfo[]).map((a) => a.address)).toEqual(["127.0.0.1"]);
  });
});

describe("TI-05 manual items", () => {
  it("adds the three types to a meeting without items and reopens after a restart", async () => {
    const meeting = await analyze("[[fake:empty]]");
    expect(meeting.items).toEqual([]);
    for (const type of ["decision", "task", "question"] satisfies ItemType[]) {
      const fields = type === "task" ? { owner: "Ana", deadline: "" } : {};
      const response = await post(`/api/meetings/${meeting.id}/items`, { type, title: ` ${type} `, ...fields });
      expect(response.statusCode).toBe(201);
    }
    await app.close();
    app = buildApp({ dataDir });
    const { items } = await get(meeting.id);
    expect(items.map((item) => item.title)).toEqual(["decision", "task", "question"]);
    for (const item of items) {
      expect(item).toMatchObject({ origin: "manual", status: "pending", quote: null, confirmed: null, deadline: null });
    }
    expect(items[1]!.owner).toEqual({ value: "Ana", source: "manual", quote: null });

    await patch(meeting, items[1]!, { title: "Edited", status: "approved" });
    expect((await get(meeting.id)).items[1]).toMatchObject({
      title: "Edited", status: "approved", origin: "manual", quote: null, confirmed: null,
    });
  });

  it("refuses an empty title, forbidden fields and an owner outside tasks", async () => {
    const meeting = await analyze("[[fake:empty]]");
    const add = async (body: object) => (await post(`/api/meetings/${meeting.id}/items`, body)).json().code;
    expect(await add({ type: "task", title: " " })).toBe("title_empty");
    expect(await add({ type: "task" })).toBe("invalid_request");
    expect(await add({ type: "task", title: "x", confirmed: true })).toBe("invalid_request");
    expect(await add({ type: "task", title: "x", quote: "y" })).toBe("invalid_request");
    expect(await add({ type: "decision", title: "x", owner: "Ana" })).toBe("task_only_field");
    expect((await get(meeting.id)).items).toEqual([]);
  });
});

describe("TI-06 rename and delete", () => {
  const rename = (id: string, payload: object) => app.inject({ method: "PATCH", url: `/api/meetings/${id}`, payload });
  const remove = (id: string) => app.inject({ method: "DELETE", url: `/api/meetings/${id}` });

  it("renames, refusing an empty title and other fields", async () => {
    const meeting = await analyze();
    const response = await rename(meeting.id, { title: "  Weekly sync  " });
    expect(response.statusCode).toBe(200);
    expect(response.json<Meeting>()).toEqual({ ...meeting, title: "Weekly sync" });
    expect((await app.inject("/api/meetings")).json().meetings[0].title).toBe("Weekly sync");

    expect((await rename(meeting.id, { title: " " })).json().code).toBe("meeting_title_empty");
    for (const body of [{}, { title: 1 }, { title: "x", items: [] }, { transcript: "x" }]) {
      expect((await rename(meeting.id, body)).json().code).toBe("invalid_request");
    }
    expect((await rename(randomUUID(), { title: "x" })).statusCode).toBe(404);
    expect((await get(meeting.id)).title).toBe("Weekly sync");
  });

  it("deletes the file", async () => {
    const kept = await analyze("[[fake:empty]] kept");
    const meeting = await analyze();
    const response = await remove(meeting.id);
    expect(response.statusCode).toBe(204);
    expect(response.body).toBe("");
    expect(await savedFiles()).toEqual([`${kept.id}.json`]);
    expect((await app.inject(`/api/meetings/${meeting.id}`)).statusCode).toBe(404);
    expect((await remove(meeting.id)).json().code).toBe("meeting_not_found");
  });

  it("refuses invalid ids and leaves damaged files as they are", async () => {
    await writeFile(path.join(root, "secret.json"), "{}");
    for (const id of ["abc", "..%2Fsecret", randomUUID()]) expect((await remove(id)).statusCode).toBe(404);
    expect(existsSync(path.join(root, "secret.json"))).toBe(true);

    const damaged = randomUUID();
    await mkdir(dataDir, { recursive: true });
    await writeFile(path.join(dataDir, `${damaged}.json`), "{ broken");
    expect((await remove(damaged)).statusCode).toBe(422);
    expect(await readFile(path.join(dataDir, `${damaged}.json`), "utf8")).toBe("{ broken");
  });

  it("never brings a deleted meeting back with a change sent at the same time", async () => {
    const meeting = await analyze();
    const item = meeting.items[0]!;
    const responses = await Promise.all([
      patch(meeting, item, { status: "approved" }),
      remove(meeting.id),
      patch(meeting, item, { title: "Late" }),
      rename(meeting.id, { title: "Late" }),
    ]);
    // The requests may run in any order. Whatever ran after the delete must fail, not recreate the file.
    expect(responses[1]!.statusCode).toBe(204);
    for (const response of responses) expect([200, 204, 404]).toContain(response.statusCode);
    expect(await savedFiles()).toEqual([]);
  });

  // The lock holds the delete back until the other changes are queued behind it. Other systems run without the lock.
  it.skipIf(!["win32", "linux"].includes(process.platform))(
    "fails the changes queued behind a delete with “Meeting not found.”",
    async () => {
      const meeting = await analyze();
      const item = meeting.items[0]!;
      const remove_ = vi.spyOn(MeetingStore.prototype, "remove");
      const update = vi.spyOn(MeetingStore.prototype, "update");
      let open!: () => void;
      const gate = new Promise<void>((resolve) => (open = resolve));
      let locked!: () => void;
      const lockTaken = new Promise<void>((resolve) => (locked = resolve));
      const holding = withLock(dataDir, meeting.id, () => {
        locked();
        return gate;
      });
      await lockTaken;

      const deleting = remove(meeting.id);
      await vi.waitFor(() => expect(remove_).toHaveBeenCalledTimes(1));
      const changes = [patch(meeting, item, { status: "approved" }), rename(meeting.id, { title: "Late" })];
      await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(2));
      open();
      await holding;

      expect((await deleting).statusCode).toBe(204);
      for (const response of await Promise.all(changes)) {
        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual({ code: "meeting_not_found", message: "Meeting not found." });
      }
      expect(await savedFiles()).toEqual([]);
    },
  );
});
