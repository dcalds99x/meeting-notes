# Spec: meeting-notes

Size: M. Approved on 2026-12-14, with manual items added. Base for the review: `a74a6879bb09486498736906f597ed306565b740`.

> The interface criteria were later adjusted by [prd-redesign-ui](../prd-redesign-ui/spec.md), which also moved the app and the tickets to English.

## Goal

A local web app: paste a meeting transcript, get decisions, tasks and open questions, review each item, add the missing ones and copy the approved ones as Markdown tickets.

## Acceptance criteria

**Analysis**
- **CA-01** After pasting a text and pressing "Analyze", I see the items grouped in Decisions, Tasks and Open questions. An empty group says nothing was found.
- **CA-02** Before sending, a notice always visible next to the button says the text goes to OpenAI through Codex CLI.
- **CA-03** Item titles and descriptions come in the language of the transcript. The interface and the ticket labels are in English.
- **CA-04** An empty text or one above 200,000 characters is refused without calling Codex. The button is disabled during the analysis.
- **CA-05** Codex missing, signed out, failing, silent for 5 minutes or answering in another format produces a specific message. The pasted text stays on screen and no meeting is saved.

**Excerpt check**
- **CA-06** Each AI item shows its original excerpt. The code looks for it in the transcript and ignores only case, whitespace (runs of spaces and line breaks equal one space) and quote style. A difference in accents, punctuation or words, an empty excerpt, or one cut inside a word or number ("plan" in "planning", "5 January" in "15 January") marks the item "unconfirmed".
- **CA-07** An owner suggested by the AI only appears if its own excerpt exists in the transcript, contains the name as a whole word and has something besides the name. Otherwise it stays empty.
- **CA-08** A deadline suggested by the AI only appears if its own excerpt exists in the transcript and contains the deadline as it was said, without cutting a word or number ("by Friday" never becomes a date). Otherwise it stays empty.
- **CA-09** The owner and deadline excerpts appear next to their fields.

**Review**
- **CA-10** I can approve or discard each item, and undo both.
- **CA-11** I can edit the title, the description and, in tasks, the owner and deadline. The title cannot be empty. The excerpt cannot be edited.
- **CA-12** Editing never changes the mark. An unconfirmed item can be approved and keeps the mark.
- **CA-13** An owner or deadline I change loses the AI excerpt and shows as "entered manually", on screen and in the ticket.

**Manual items**
- **CA-20** In an open meeting, even one without items, I can add a decision, task or question with a required title, a description and, in tasks, an owner and deadline. It starts as pending and is saved with the meeting.
- **CA-21** A manual item has no excerpt and no "unconfirmed" mark. It shows as "added manually", on screen and in the ticket. It can be edited, approved and discarded like the others, and editing does not change that mark.

**Tickets**
- **CA-14** "Copy approved" copies one ticket per approved item, and only those, with type, title, description and excerpt (in a manual item, the CA-21 mark replaces the excerpt). Tasks also have the owner and deadline, or "not provided".
- **CA-15** The ticket of an unconfirmed AI item warns that the excerpt was not found in the transcript.
- **CA-16** With nothing approved, the button is disabled. If the browser denies the copy, the Markdown appears on screen to copy by hand.

**Storage and access**
- **CA-17** Each analyzed meeting is saved in `%LOCALAPPDATA%\meeting-notes\<id>.json` with transcript, items and reviews. After restarting the app, I can open it from the list as I left it.
- **CA-18** A damaged file does not stop other meetings from opening and is not changed. The list says it could not be read.
- **CA-19** The server listens only on `127.0.0.1` and refuses requests whose `Host` or `Origin` is another address.

## Approach

A single npm package. Fastify serves the API and the built interface. The excerpt and ticket rules are pure functions, without network or disk.

**Codex.** One call per analysis: `codex exec` with `--output-schema`, `--ephemeral`, `--ignore-user-config`, `--ignore-rules`, `--skip-git-repo-check`, `-s read-only` and `--disable shell_tool`, without web search or connectors, in a temporary folder deleted at the end.
- The transcript goes through stdin, never the command line, and the prompt treats it as data, not instructions.
- On Windows, `codex` is a `.cmd`. The app finds the package's `codex.js` and runs it with Node, without a shell. On timeout it stops the whole process tree.
- Tested on 2026-12-14 with codex-cli 0.167.1 and a made-up text: it answered in the requested format in 17 s.

**Check.** The AI only proposes values and excerpts. The server computes the marks and does not accept that field from the browser.

**Saving.** A temporary file followed by a rename, one change at a time per meeting.

| API | Effect |
| --- | --- |
| `POST /api/meetings` `{ title?, transcript }` | Analyzes, checks, saves and returns the meeting |
| `GET /api/meetings` | Lists `id`, title and date, plus the unreadable files |
| `GET /api/meetings/:id` | Returns the meeting. `:id` only accepts a UUID |
| `POST /api/meetings/:id/items` `{ type, title, description?, owner?, deadline? }` | Adds a manual item and returns the meeting. Refuses other fields, and an owner or deadline outside tasks |
| `PATCH /api/meetings/:id/items/:itemId` | Changes `status`, `title`, `description`, `owner`, `deadline` and returns the meeting. Refuses other fields |

Errors: `{ code, message }`. The types are in `src/shared/types.ts`.

**Ticket format** (tickets separated by `---`):

```md
## [Task] Write the migration

> ⚠️ **Unconfirmed:** the excerpt below was not found in the transcript.

**Description:** ...

**Owner:** Bia  
**Deadline:** by Friday (entered manually)

**Original excerpt:**
> Bia: I'll write the migration by Friday.
```

In a manual item, the line `**Source:** added manually` replaces the warning and the excerpt.

## Tests

| ID | Layer | Case | Criteria |
| --- | --- | --- | --- |
| TU-01 | Unit | Excerpt with different case, spaces and quotes; different accents, punctuation or words; empty; cut; long repetitive text without hanging | CA-06 |
| TU-02 | Unit | Owner and deadline: valid, missing excerpt, value outside it, "Ana" in "bananas", excerpt with only the name | CA-07, CA-08 |
| TU-03 | Unit | Tickets of the three types, empty fields, warning, manual value, manual item, multi-line excerpt | CA-13 to CA-15, CA-21 |
| TI-01 | API | Full analysis with the fake Codex, reopened by a new server | CA-01, CA-17 |
| TI-02 | API | Text limits and each Codex failure, with no file saved | CA-04, CA-05 |
| TI-03 | API | Edits and status changes keep the mark; forbidden fields and empty titles refused; simultaneous changes kept | CA-10 to CA-13 |
| TI-04 | API | Damaged file, invalid id, external `Host` and `Origin`, listening address | CA-18, CA-19 |
| TI-05 | API | Manual items of the three types, reopened after a restart; refused fields | CA-20, CA-21 |
| TW-01 | Interface | Notice, groups, excerpts, marks, edit, approve, discard, manual item, keyboard focus, error with text kept, copy and denied copy | CA-01, CA-02, CA-04, CA-05, CA-09 to CA-13, CA-16, CA-20, CA-21 |
| M-01 | Manual | One real analysis in Portuguese and one in English, with made-up texts | CA-03 |

## Confirmed assumptions

- **P-1** I can fill in the owner and deadline by hand, marked "entered manually". The excerpt rule applies to what the AI suggests.
- **P-2** If the transcript does not say who is speaking, the owner stays empty.
- **P-3** Editing an approved item keeps it approved.
- **P-4** The meeting title is optional. Without it, the app uses the date and time.

## Known limits

- A confirmed excerpt proves the passage exists, not that the AI understood it.
- Transcripts stay on disk without encryption.
- Accepted on 2026-12-14: for negative values with a currency, a cut that loses the sign is not detected ("15" in "-R$ 15").
- The cut rule is conservative: in "room 12 300 people", the excerpt "300 people" is "unconfirmed".

## Out of scope

Jira, audio, sign-in and publishing on the internet. Also: deleting meetings in the interface, changing an item's type and analyzing a saved meeting again.
