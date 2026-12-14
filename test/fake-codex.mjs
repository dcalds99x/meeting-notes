// Stands in for the Codex CLI. A marker in the transcript chooses the behavior:
// [[fake:error]] [[fake:login]] [[fake:timeout]] [[fake:invalid]] [[fake:empty]]
// Without a marker it answers with fixed items, written for test/sample.txt.
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const option = (name) => args[args.indexOf(name) + 1];

if (args[0] === "--version") process.exit(0);
if (args[0] === "login") process.exit(existsSync("logged-out") ? 1 : 0);

const prompt = readFileSync(0, "utf8");
if (process.env.FAKE_CODEX_LOG) {
  appendFileSync(process.env.FAKE_CODEX_LOG, JSON.stringify({ args, cwd: process.cwd(), prompt }) + "\n");
}
JSON.parse(readFileSync(option("--output-schema"), "utf8"));
const marker = /\[\[fake:(\w+)\]\]/.exec(prompt)?.[1];
const answer = (text) => writeFileSync(option("--output-last-message"), text);

const item = (type, title, quote, extra = {}) => ({
  type, title, description: `Description: ${title}`, quote, owner: null, deadline: null, ...extra,
});

if (marker === "error") {
  process.stderr.write(`user\n${prompt}\nERROR: simulated failure\n`);
  process.exit(1);
} else if (marker === "login") {
  writeFileSync("logged-out", "");
  process.exit(1);
} else if (marker === "timeout") {
  // A grandchild, like the real CLI, to prove the whole process tree is stopped.
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "inherit" });
  if (process.env.FAKE_CODEX_PID_FILE) writeFileSync(process.env.FAKE_CODEX_PID_FILE, String(child.pid));
  setInterval(() => {}, 1000);
} else if (marker === "invalid") {
  answer('{"items":[{"type":"other"}]}');
} else if (marker === "empty") {
  answer('{"items":[]}');
} else {
  answer(JSON.stringify({
    items: [
      item("decision", "Use Postgres", "WE WILL use  'Postgres' in the project."),
      item("decision", "Hire one more person", "We will hire one more person."),
      item("task", "Write the migration", "I'll write the migration by Friday", {
        owner: { value: "Bia", quote: "Bia: I'll write the migration" },
        deadline: { value: "by Friday", quote: "I'll write the migration by Friday" },
      }),
      item("task", "Review the contract", "someone needs to review the contract", {
        owner: { value: "Caio", quote: "Caio" },
        deadline: { value: "12/18/2026", quote: "someone needs to review the contract" },
      }),
      item("question", "Who approves the budget?", "Who approves the budget?"),
    ],
  }));
}
