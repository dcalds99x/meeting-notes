import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { MEETING_ID, type Meeting, type MeetingList } from "../shared/types";
import { AppError } from "./errors";
import { withLock } from "./lock";
import { isMeeting } from "./schemas";

/** One JSON file per meeting. */
export class MeetingStore {
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(private readonly dir: string) {}

  async list(): Promise<MeetingList> {
    let names: string[];
    try {
      names = (await readdir(this.dir)).filter((name) => name.endsWith(".json"));
    } catch (error) {
      if (isNotFound(error)) return { meetings: [], unreadable: [] };
      throw error;
    }
    const result: MeetingList = { meetings: [], unreadable: [] };
    for (const name of names) {
      try {
        const { id, title, createdAt } = await this.get(name.slice(0, -".json".length));
        result.meetings.push({ id, title, createdAt });
      } catch {
        result.unreadable.push(name);
      }
    }
    result.meetings.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return result;
  }

  async get(id: string): Promise<Meeting> {
    const file = this.file(id);
    let data: unknown;
    try {
      data = JSON.parse(await readFile(file, "utf8"));
    } catch (error) {
      throw new AppError(isNotFound(error) ? "meeting_not_found" : "meeting_unreadable");
    }
    if (!isMeeting(data) || data.id !== id || Number.isNaN(Date.parse(data.createdAt))) {
      throw new AppError("meeting_unreadable");
    }
    return data;
  }

  async save(meeting: Meeting): Promise<void> {
    const file = this.file(meeting.id);
    const temporary = `${file}.${randomUUID()}.tmp`;
    await mkdir(this.dir, { recursive: true });
    try {
      await writeFile(temporary, JSON.stringify(meeting, null, 2), "utf8");
      await replaceFile(temporary, file);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
  }

  /**
   * Runs changes to the same meeting one after another, so none is lost: the queue keeps the order of
   * this server's requests and the lock covers other servers using the same folder.
   */
  update(id: string, change: (meeting: Meeting) => void): Promise<Meeting> {
    return this.inTurn(id, async () => {
      const meeting = await this.get(id);
      change(meeting);
      await this.save(meeting);
      return meeting;
    });
  }

  /** Deletes the file for good. A damaged file is refused and left as it is. */
  remove(id: string): Promise<void> {
    return this.inTurn(id, async () => {
      await this.get(id);
      await rm(this.file(id));
    });
  }

  /** Runs `locked` after the changes already queued for this meeting, holding the lock. */
  private inTurn<T>(id: string, locked: () => Promise<T>): Promise<T> {
    const run = async () => {
      await this.get(id); // refuses invalid and unknown ids before they reach the lock
      return withLock(this.dir, id, locked);
    };
    const result = (this.queues.get(id) ?? Promise.resolve()).then(run, run);
    this.queues.set(id, result);
    const release = () => {
      if (this.queues.get(id) === result) this.queues.delete(id);
    };
    result.then(release, release);
    return result;
  }

  private file(id: string): string {
    if (!MEETING_ID.test(id)) throw new AppError("meeting_not_found");
    return path.join(this.dir, `${id}.json`);
  }
}

function isNotFound(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

/** On Windows, an antivirus or indexer can hold the target for a moment. */
async function replaceFile(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await rename(from, to);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "";
      if (attempt === 5 || !["EPERM", "EACCES", "EBUSY"].includes(code)) throw error;
      await sleep(attempt * 40);
    }
  }
}
