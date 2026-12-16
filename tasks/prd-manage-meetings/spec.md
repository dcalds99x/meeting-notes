# Spec: manage-meetings

Size: M. Requested on 2026-12-15.

## Goal

Rename and delete a meeting from the app. Today a meeting keeps its automatic title ("Meeting on Dec 14, 2026, 10:30 AM") forever, and deleting one means finding its file in PowerShell. Also keep the README screenshots reproducible with one command, as in `dcalds99x/squadai`.

## Acceptance criteria

**Rename**
- **CA-01** On an open meeting, "Rename", next to the "Meetings" link, turns the title into a field with "Save" and "Cancel". Enter saves, Esc cancels, and focus returns to the title.
- **CA-02** An empty title is refused with a message, and nothing is saved. The new title shows in the meeting, in the list and in the window title.
- **CA-03** Leaving the meeting with a changed, unsaved title asks first, like an unsaved item edit. Both can be open at once.

**Delete**
- **CA-04** "Delete", next to "Rename", asks for confirmation, naming the meeting and saying that the file is deleted for good and that what was sent to OpenAI is not.
- **CA-05** After confirming, the list opens with "“<title>” was deleted.", and the browser's back does not return to the deleted meeting. Canceling changes nothing.
- **CA-06** If deleting fails, the meeting stays open with the error.

**API**
- **CA-07** `PATCH /api/meetings/:id` `{ title }` renames and returns the meeting. It refuses other fields and an empty title.
- **CA-08** `DELETE /api/meetings/:id` removes the file and answers 204. An unknown or invalid id answers 404. A damaged file answers 422 and is not changed, as in the existing rule for damaged files.
- **CA-09** Both run in the same queue and lock as item changes, so a change that arrives during a delete fails with "Meeting not found." and never recreates the file.

**Screenshots**
- **CA-10** `npm run screenshots` starts the app with the fake Codex and made-up meetings in a temporary folder, drives a headless Edge or Chrome and rewrites `docs/images`. It never touches the user's meetings or calls OpenAI.

## Approach

- `MeetingStore.remove(id)` and a `title` change go through `MeetingStore.update`'s queue and lock.
- The unsaved-changes flag becomes a set of open forms, so a rename and an item edit can be unsaved at the same time.
- The screenshot script uses the Chrome DevTools Protocol over Node's built-in WebSocket, with no new dependency. `BROWSER` overrides the browser path.

## Tests

| ID | Layer | Case | Criteria |
| --- | --- | --- | --- |
| TI-06 | API | Rename; empty title and other fields refused; delete; unknown, invalid and damaged files; change during a delete | CA-07 to CA-09 |
| TW-04 | Interface | Rename with Enter, Esc and Save; empty title; list and window title; unsaved title on leaving | CA-01 to CA-03 |
| TW-05 | Interface | Delete confirmed, canceled and failed; notice; back | CA-04 to CA-06 |
| M-01 | Manual | `npm run screenshots` | CA-10 |

## Out of scope

Deleting damaged files from the app, undoing a delete, deleting several meetings at once.
