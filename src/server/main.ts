import { existsSync } from "node:fs";
import path from "node:path";
import { buildApp, HOST } from "./app";

function dataDir(): string {
  if (process.env.MEETING_NOTES_DIR) return path.resolve(process.env.MEETING_NOTES_DIR);
  if (process.env.LOCALAPPDATA) return path.join(process.env.LOCALAPPDATA, "meeting-notes");
  throw new Error("Set LOCALAPPDATA or MEETING_NOTES_DIR to choose where meetings are saved.");
}

try {
  const port = Number(process.env.PORT ?? 4517);
  const dir = dataDir();
  const webDir = path.resolve(import.meta.dirname, "../../dist/web");
  if (!existsSync(webDir)) console.warn("The interface is not built. Run “npm run build” or use “npm run dev”.");
  await buildApp({ dataDir: dir, webDir }).listen({ host: HOST, port });
  console.log(`Meeting Notes: http://${HOST}:${port}\nMeetings in: ${dir}`);
} catch (error) {
  const { code, message } = error as NodeJS.ErrnoException;
  console.error(code === "EADDRINUSE" ? "The port is already in use. Set another one in the PORT variable." : message);
  process.exit(1);
}
