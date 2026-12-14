import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import { createServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { AppError } from "./errors";

const WAIT_LIMIT_MS = 10_000;
const RETRY_MS = 10;

/**
 * Lets one process at a time run `action` for the same folder and id, including other copies of the app.
 * Only one process can listen on a named pipe, and the system frees the name even after a crash, so
 * there is no abandoned lock to clean up. Linux has the same behavior with abstract sockets. Other
 * systems have no equivalent and run without the lock.
 */
export async function withLock<T>(dir: string, id: string, action: () => Promise<T>): Promise<T> {
  const prefix = { win32: "\\\\.\\pipe\\", linux: "\0" }[process.platform as string];
  if (prefix === undefined) return action();

  // The same folder can be reached by different paths.
  const key = createHash("sha256").update(await realpath(dir)).digest("hex").slice(0, 32);
  const name = `${prefix}meeting-notes-${key}-${id}`;
  const deadline = Date.now() + WAIT_LIMIT_MS;
  let release = await listen(name);
  while (!release) {
    if (Date.now() > deadline) throw new AppError("meeting_busy");
    await sleep(RETRY_MS);
    release = await listen(name);
  }
  try {
    return await action();
  } finally {
    await release();
  }
}

/** Returns the function that frees the name, or null if someone else has it. */
function listen(name: string): Promise<(() => Promise<void>) | null> {
  return new Promise((resolve, reject) => {
    const server = createServer((socket) => socket.destroy());
    server.once("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "EADDRINUSE") resolve(null);
      else reject(error);
    });
    server.listen(name, () => resolve(() => new Promise((done) => server.close(() => done()))));
  });
}
