export const meta = {
  name: "sdd-run",
  description: "Implement approved SDD units in order, then review, QA and one fix round",
  phases: [
    { title: "Implement", detail: "One worker per unit, in order" },
    { title: "Check", detail: "Independent review, plus QA when there is a UI" },
    { title: "Fix", detail: "At most one fix round and one recheck" },
  ],
};

// args: { slug, base, ui?, spec?, units: [{ id, tasks, tier, verify, done? }] }

// bb checks these before a run, so they must stay literal. To change them, edit
// profiles.json and run the installer again, or edit the values here.
const WORKERS = {
  light: (prompt, label, phase, schema) =>
    agent(prompt, { label, phase, schema, provider: "codex", model: "gpt-6-luna", reasoningLevel: "medium" }),
  standard: (prompt, label, phase, schema) =>
    agent(prompt, { label, phase, schema, provider: "claude-code", model: "claude-sonnet-5-5", reasoningLevel: "medium" }),
  strong: (prompt, label, phase, schema) =>
    agent(prompt, { label, phase, schema, provider: "claude-code", model: "claude-opus-5-5", reasoningLevel: "high" }),
  review: (prompt, label, phase, schema) =>
    agent(prompt, { label, phase, schema, provider: "codex", model: "gpt-6.2-sol", reasoningLevel: "high" }),
};

const input = args || {};
const TIERS = ["light", "standard", "strong"];
for (const key of ["slug", "base"]) {
  if (typeof input[key] !== "string" || input[key] === "") throw new Error("args." + key + " is required");
}
if (!Array.isArray(input.units)) throw new Error("args.units must be an array");
for (const unit of input.units) {
  if (!unit.id || !Array.isArray(unit.tasks) || unit.tasks.length === 0) throw new Error("Each unit needs id and tasks");
  if (TIERS.indexOf(unit.tier) < 0) throw new Error("Unit " + unit.id + " has an unknown tier");
  if (!unit.verify) throw new Error("Unit " + unit.id + " needs a verify command");
}

const dir = "tasks/prd-" + input.slug;
const docs = input.spec ? dir + "/" + input.spec : dir + "/prd.md and " + dir + "/techspec.md";

// Same first lines for every worker, so the provider can reuse its prompt cache.
const COMMON = [
  "You are one worker in a spec-driven run. Do only your part and do not start other agents or threads.",
  "Read only what you need: search first, open ranges rather than whole large files, and filter long command output to failures.",
  "Do not commit, push, change branches or edit prd.md, techspec.md, spec.md or plan.json.",
  "Stop every process you start. Report facts you checked; never report a command as passing unless you ran it.",
].join("\n");

const text = (max) => ({ type: "string", maxLength: max });

const UNIT_RESULT = {
  type: "object",
  required: ["status", "verify", "summary", "reason"],
  properties: {
    status: { enum: ["done", "failed", "blocked"] },
    verify: { enum: ["pass", "fail", "not_run"] },
    summary: text(500),
    reason: text(800),
  },
};
const FINDING = {
  type: "object",
  required: ["severity", "where", "problem", "fix"],
  properties: {
    severity: { enum: ["blocking", "minor"] },
    where: text(200),
    problem: text(500),
    fix: text(400),
  },
};
const CHECK_RESULT = {
  type: "object",
  required: ["complete", "findings", "notes"],
  properties: {
    complete: { type: "boolean" },
    findings: { type: "array", maxItems: 12, items: FINDING },
    notes: text(800),
  },
};
const RECHECK_RESULT = {
  type: "object",
  required: ["complete", "open", "notes"],
  properties: {
    complete: { type: "boolean" },
    open: { type: "array", maxItems: 12, items: FINDING },
    notes: text(500),
  },
};

function run(tier, label, phaseName, schema, prompt) {
  return WORKERS[tier](COMMON + "\n\n" + prompt, label, phaseName, schema);
}

// A worker that crashes must never look like a worker that found nothing.
async function attempt(thunk, label) {
  try {
    return await thunk();
  } catch (error) {
    log(label + " did not finish: " + String((error && error.message) || error).slice(0, 300));
    return null;
  }
}

const completed = input.units.filter((u) => u.done).map((u) => u.id);
const handoff = [];
const finish = (verdict, reason, extra) =>
  Object.assign({ slug: input.slug, verdict, reason, completed, units: handoff }, extra || {});

// 1. Implement, in order: every worker shares the same folder.
for (const unit of input.units) {
  if (unit.done) continue;
  const files = unit.tasks.map((n) => dir + "/task_" + n + ".md").join(", ");
  const earlier = handoff.length
    ? "\nAlready done in this run:\n" + handoff.map((h) => "- " + h.id + ": " + h.summary).join("\n")
    : "";
  const base =
    "Implement these tasks, in order: " + files + ".\n" +
    "They are meant to be self-contained. Open techspec.md only where a task points to it." + earlier + "\n" +
    "Write the listed tests. Then run: " + unit.verify + "\n" +
    "When it passes, tick the finished items in the task files and in " + dir + "/tasks.md.\n" +
    "status: done only if everything is implemented and the command passes. " +
    "blocked if you need a product or scope decision (put the question in reason). Otherwise failed.";

  let result = await attempt(
    () => run(unit.tier, "implement:" + unit.id, "Implement", UNIT_RESULT, base),
    unit.id,
  );
  const ok = (r) => r !== null && r.status === "done" && r.verify === "pass";

  if (!ok(result) && !(result && result.status === "blocked") && unit.tier !== "strong") {
    log(unit.id + ": one retry on the strong tier");
    const why = result ? result.reason || result.summary : "the worker stopped before reporting";
    result = await attempt(
      () =>
        run("strong", "retry:" + unit.id, "Implement", UNIT_RESULT,
          base + "\n\nA previous worker left partial work in the tree. Continue from it, do not start over. It reported: " + why),
      unit.id + " retry",
    );
  }
  if (!ok(result)) {
    const blocked = result !== null && result.status === "blocked";
    return finish(
      blocked ? "blocked" : "incomplete",
      unit.id + ": " + (result ? result.reason || result.summary : "worker did not finish"),
    );
  }
  completed.push(unit.id);
  handoff.push({ id: unit.id, summary: result.summary });
}

// 2. Review and QA only read, so they can run together.
const diff =
  "The change is everything since commit " + input.base + ": use git status --short, git diff " + input.base +
  " and read untracked files. Leave the source unchanged. The requirements are in " + docs + ".";

const checks = [
  () =>
    run("review", "review", "Check", CHECK_RESULT,
      diff + "\nReview it as someone who did not write it. Start with git diff --stat, then read the changed code. " +
      "Check each acceptance criterion, correctness, security, broken callers and missing tests, and run the project's full checks once.\n" +
      "blocking: a criterion not met, a real bug, a security problem or a failing check, with evidence. minor: anything else worth a line. No style opinions.\n" +
      "complete: true only if you covered every changed file and ran the checks; otherwise explain in notes."),
];
if (input.ui) {
  checks.push(() =>
    run("standard", "qa", "Check", CHECK_RESULT,
      diff + "\nRun the application on free ports and test in a browser only the criteria that have an interface, " +
      "including keyboard use and the empty and error states. Save screenshots of failures only, in " + dir + "/evidences/.\n" +
      "blocking: a criterion that fails, with steps to reproduce. complete: true only if every interface criterion was exercised."),
  );
}
phase("Check");
const results = await parallel(checks);
const usable = results.filter(Boolean);
const findings = usable.flatMap((r) => r.findings);
const minor = findings.filter((f) => f.severity === "minor");
const blocking = findings.filter((f) => f.severity === "blocking");
const gaps = results
  .map((r, i) => {
    const name = i === 0 ? "review" : "qa";
    if (r === null) return name + " did not finish";
    return r.complete ? null : name + " was partial: " + r.notes;
  })
  .filter(Boolean);

if (blocking.length === 0) {
  return gaps.length
    ? finish("incomplete", gaps.join("; "), { minor })
    : finish("approved", "All checks passed", { minor });
}

// 3. One fix round for review and QA together, then a recheck of those findings only.
const list = blocking.map((f, i) => i + 1 + ". " + f.where + ": " + f.problem + " Suggested: " + f.fix).join("\n");
const fixed = await attempt(
  () =>
    run("strong", "fix", "Fix", UNIT_RESULT,
      diff.replace(" Leave the source unchanged.", "") +
      "\nFix the root cause of each finding and add a regression test where one is possible. Leave everything else alone. " +
      "If a finding is wrong, do not change the code for it; say why in summary. Then run the project's checks.\n" +
      "blocked if a fix needs a scope change (put the question in reason).\n\nFindings:\n" + list),
  "fix",
);
if (fixed === null) return finish("incomplete", "The fix worker did not finish", { open: blocking, minor });
if (fixed.status === "blocked") return finish("blocked", fixed.reason, { open: blocking, minor });

const recheck = await attempt(
  () =>
    run("review", "recheck", "Fix", RECHECK_RESULT,
      diff + "\nCheck only whether these findings are resolved and whether their fixes broke anything. Run the project's checks once.\n" +
      "open: findings still unresolved, or new blocking problems caused by the fixes. The fixer reported: " + fixed.summary + "\n\nFindings:\n" + list),
  "recheck",
);
if (recheck === null) return finish("incomplete", "The recheck did not finish", { open: blocking, minor });
if (recheck.open.length) return finish("changes_needed", recheck.notes || "Findings remain open", { open: recheck.open, minor });
if (fixed.verify !== "pass") gaps.push("the project's checks did not pass after the fix: " + (fixed.reason || fixed.summary));
if (!recheck.complete) gaps.push("recheck was partial: " + recheck.notes);
return gaps.length
  ? finish("incomplete", gaps.join("; "), { minor })
  : finish("approved", "Blocking findings were fixed and rechecked", { minor });
