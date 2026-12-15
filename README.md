<div align="center">

# Meeting Notes

**Turn a meeting transcript into tickets you can trust, because every item shows the words it came from.**

Paste the transcript, review one item at a time, and copy what you approved as Markdown.

[![CI](https://github.com/dcalds99x/meeting-notes/actions/workflows/ci.yml/badge.svg)](https://github.com/dcalds99x/meeting-notes/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-19-20232A?logo=react&logoColor=61DAFB)
![Fastify](https://img.shields.io/badge/Fastify-5-000000?logo=fastify&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)
![Runs locally](https://img.shields.io/badge/runs-on%20your%20computer-0B5FD3?style=flat)
![License](https://img.shields.io/badge/license-MIT-lightgrey)

[Features](#features) · [How it works](#how-it-works) · [Engineering decisions](#engineering-decisions) · [Quick start](#quick-start) · [Your data](#your-data) · [Development](#development)

<img src="docs/images/review.png" alt="Reviewing a meeting: decided items are folded, one task is open with its excerpt, and the transcript beside it highlights the same words" width="100%" />

</div>

## What it is

AI is good at pulling decisions and tasks out of a long conversation. It is also good at inventing one that nobody said. Meeting Notes treats the AI's answer as a suggestion: the code checks every excerpt against the transcript, and a person approves every item.

It is a small web app that runs on your computer. It uses the Codex CLI you are already signed in to, so there is no API key to set up and no server to host.

> **Privacy:** when you analyze, the transcript text is sent to OpenAI through Codex CLI. Everything else stays on your computer.

## Features

<table>
<tr>
<td width="50%"><img src="docs/images/new-meeting.png" alt="New meeting form with a pasted transcript" /></td>
<td width="50%"><img src="docs/images/done.png" alt="A finished review with the copy button highlighted" /></td>
</tr>
<tr>
<td><b>Paste and analyze.</b> Codex finds the decisions, tasks and open questions, in the language of the transcript. Up to 200,000 characters at a time.</td>
<td><b>One item at a time.</b> Approve or discard, and the next pending item opens. When nothing is left, copying the approved items becomes the main action.</td>
</tr>
<tr>
<td><img src="docs/images/list.png" alt="The list of saved meetings" /></td>
<td align="center"><img src="docs/images/phone-dark.png" alt="The same review in a narrow window with the dark theme" width="46%" /></td>
</tr>
<tr>
<td><b>Pick up where you left off.</b> Every decision is saved at once. Close the app and reopen the meeting later, exactly as it was.</td>
<td><b>Fits any window.</b> Light and dark themes follow the system, and the whole review works from the keyboard.</td>
</tr>
</table>

Also: see any confirmed excerpt highlighted in the full transcript, edit what the AI wrote, and add the items it missed.

### What "Unconfirmed" means

The excerpt the AI quoted is not in the transcript, or it was cut in the middle of a word or number. You can still approve the item, and its ticket carries the warning.

No mark proves that the excerpt exists, not that the AI understood it. That is why the excerpt is always on screen before you approve.

### What you copy

```md
## [Task] Write the checkout rollback plan

**Description:** How to return to the old version and who to tell.

**Owner:** Bia  
**Deadline:** by Thursday

**Original excerpt:**
> Bia: I'll write the rollback plan by Thursday.
```

## How it works

```mermaid
flowchart LR
  subgraph Browser
    UI["React UI"]
  end

  subgraph server["Local server · Fastify · 127.0.0.1 only"]
    API["API"]
    CHECK["Excerpt check"]
    STORE["Meeting store"]
  end

  CODEX["Codex CLI<br/>read-only, no tools"]
  FILES[("One JSON file<br/>per meeting")]

  UI -- "transcript" --> API
  API -- "stdin" --> CODEX
  CODEX -- "suggested items" --> CHECK
  CHECK -- "confirmed or not" --> STORE
  UI -- "review" --> API
  API --> STORE
  STORE <--> FILES
```

1. The server runs one `codex exec` in an empty temporary folder, with an output schema, and deletes the folder at the end.
2. Each excerpt is searched in the transcript. Only letter case, spacing and quote style may differ. "5 January" does not match inside "15 January".
3. A task's owner and deadline need an excerpt of their own. Without one, the field stays empty instead of guessed.
4. You review, and the tickets are built from what you approved.

## Engineering decisions

| Decision | Why |
| --- | --- |
| The code confirms excerpts, not the model | A model asked to check itself can be wrong twice. A text search cannot invent a match. |
| The transcript is untrusted input | It goes through stdin and is marked as data in the prompt. Codex runs read-only, without shell, web or connectors. |
| Local only | The server listens on `127.0.0.1` and refuses other `Host` and `Origin` values, so another site cannot reach it through your browser. |
| Files instead of a database | One JSON file per meeting is easy to find, back up and delete. Writes are atomic, and a lock keeps two copies of the app from losing changes. |
| Damaged files are never touched | A file that fails validation is listed as unreadable and left as it is. The other meetings keep working. |
| Plain CSS, no component library | The interface is three screens. The only runtime dependency in the browser is React. |

The requirements and test plans are in [`tasks/`](tasks): [the app](tasks/prd-meeting-notes/spec.md) and [the interface](tasks/prd-redesign-ui/spec.md).

## Quick start

Requirements:

- Windows with Node.js 22.13 or later in the 22 line, or 24 and up
- Codex CLI, installed and signed in: `npm install -g @openai/codex`, then `codex login`

```powershell
git clone https://github.com/dcalds99x/meeting-notes.git
cd meeting-notes
npm install
npm run build
npm start
```

Open http://127.0.0.1:4517.

### Try it without calling OpenAI

This uses a fake Codex with fixed answers and a separate folder for the meetings:

```powershell
$env:CODEX_BIN = "$PWD\test\fake-codex.mjs"
$env:MEETING_NOTES_DIR = "$env:TEMP\meeting-notes-fake"
npm start
```

Paste the content of [`test/sample.txt`](test/sample.txt). Markers in the text, such as `[[fake:error]]` and `[[fake:empty]]`, simulate other results. See [`test/fake-codex.mjs`](test/fake-codex.mjs).

## Your data

Each meeting is one file, **not encrypted**, with the full transcript and the items:

```text
%LOCALAPPDATA%\meeting-notes\<id>.json
```

The app has no delete button. To delete a meeting, remove its file:

1. Find it. This lists the file, title and date of each meeting:

   ```powershell
   Get-ChildItem "$env:LOCALAPPDATA\meeting-notes\*.json" | ForEach-Object {
     $m = Get-Content $_.FullName -Raw -Encoding UTF8 | ConvertFrom-Json
     [pscustomobject]@{ File = $_.Name; Title = $m.title; Date = $m.createdAt }
   }
   ```

2. Delete it, replacing `<id>`. This skips the Recycle Bin:

   ```powershell
   Remove-Item "$env:LOCALAPPDATA\meeting-notes\<id>.json"
   ```

3. Reload the page.

This deletes the local copy, not what was already sent to OpenAI.

## Development

| Command | What it does |
| --- | --- |
| `npm run dev` | API and interface with live reload, at http://127.0.0.1:5173 |
| `npm test` | All tests, always with the fake Codex |
| `npm run typecheck` | Strict TypeScript check |
| `npm run build` | Builds the interface into `dist/web` |

CI runs the type check, the tests and the build on Windows for every pull request.

| Variable | Use | Default |
| --- | --- | --- |
| `PORT` | Server port | `4517` |
| `MEETING_NOTES_DIR` | Folder of the meetings | `%LOCALAPPDATA%\meeting-notes` |
| `CODEX_BIN` | What to run as Codex: an executable, a `.js`, `.mjs` or `.cjs` script, or npm's `codex.cmd` | `codex` from `PATH` |

### Tests

| File | Covers |
| --- | --- |
| `test/evidence.test.ts` | The excerpt rules: accents, punctuation, cut words and numbers, long repetitive text |
| `test/ticket.test.ts` | The Markdown tickets, including text that tries to break out of one |
| `test/api.test.ts` | The API with real files: Codex failures, limits, simultaneous changes, damaged files, access |
| `test/web.test.tsx` | The interface against the real API: navigation, review flow, focus, failures, transcript |

### Repository layout

```
src/
  server/    Fastify API, Codex process, meeting files, lock between processes
  shared/    Types, excerpt check and ticket format, used by both sides
  web/       React interface
test/        Tests, the fake Codex and a sample transcript
docs/images/ Screenshots
tasks/       Specs and reports
```

## License

[MIT](LICENSE)
