# Spec: redesign-ui

Size: M. Approved on 2026-12-14. Visual reference: [proposal.html](proposal.html).

## Goal

Review a meeting one item at a time, on a clean screen. Each screen has one title, one piece of content and at most one highlighted button. Everything in the repository and the app is in English, with a README that presents the project.

## Acceptance criteria

The interface criteria of [prd-meeting-notes](../prd-meeting-notes/spec.md) still apply (CA-01, CA-02, CA-04 to CA-06, CA-09 to CA-13, CA-16, CA-18, CA-20, CA-21), adjusted by P-1 and P-2.

**Screens**
- **CA-01** There are three screens, in one centered column and without a sidebar: Meetings (list and "New meeting"), New meeting and the open meeting. The last two have a "Meetings" link to go back. Unreadable files appear at the end of the list. With no saved meetings, the list says so and keeps "New meeting".
- **CA-02** Each screen has its own address (`#/`, `#/new`, `#/<id>`): reloading keeps the screen, and the browser's back and forward work. An invalid address shows the list and the error. Leaving the form loses neither the pasted text nor a running analysis. When the analysis ends, the result opens if the user is on the form; on another screen, a notice appears instead.

**Review**
- **CA-03** One item is open and the others are one line each: status, title and, on the right, the owner and deadline, or "Unconfirmed" (not on discarded lines). When the meeting opens, the first pending item is already open. Clicking a line opens its item and folds the previous one.
- **CA-04** The open item shows title, description, owner and deadline (tasks), excerpt, "Approve", "Discard" and "Edit". Approving is only possible with the item open, so always with the excerpt in view.
- **CA-05** Approving or discarding folds the item and opens the next pending one in screen order, wrapping to the start of the list. Focus goes to its title, visible in the window. If saving fails, the item stays open with the error.
- **CA-06** Under the title, the text says how many items are left to review, or "All reviewed". "Copy approved (n)" stays neutral while items are pending and becomes the highlighted button at the end, when the page returns to the top and focus moves to it, if anything was approved.
- **CA-07** Pending, approved and discarded differ by shape and by text for screen readers, not only by color. A decided item, when open, offers "Undo approval" or "Restore".
- **CA-08** Leaving an item with a changed and unsaved edit does not drop it silently: the app asks first.

**Checking**
- **CA-09** "Show in transcript", only on confirmed excerpts, opens the saved transcript at the excerpt, highlighted. It uses the same rule as the check: it never highlights a cut match ("5 January" in "15 January"). "Transcript", at the top, opens the text without a highlight.
- **CA-10** From 1000 px up, the transcript opens beside the list without covering it. Below that, it takes the whole screen. "Close" and Esc close it and return the focus.

**Look and accessibility**
- **CA-11** Follows the proposal: neutral background, one action color (blue), amber only for "unconfirmed", the system font, and hierarchy through size, weight and space. Only the open item has a background. No pills, shadows, gradients, emojis or extra explanations.
- **CA-12** At 1280 × 720, the first pending item fits on screen with its buttons, and "Analyze" is visible without scrolling, with the OpenAI notice beside it. The character counter only appears from 180,000 characters.
- **CA-13** Light and dark themes follow the system. Text contrast is at least 4.5:1, and field borders and focus at least 3:1. Everything works from the keyboard, and nothing scrolls sideways from 360 to 1920 px, even with long words.

**Language**
- **CA-14** Interface, messages, tickets, tests, documents and README are in English. Content from a transcript keeps its own language. The README follows the structure of `dcalds99x/squadai`, with screenshots of the real app and made-up data.

## Approach

- React and plain CSS, with no new dependency. The API and the saved files do not change.
- `MeetingView` holds which item is open; `ItemCard` splits into a row and an open item.
- `evidence.ts` exports the position of an excerpt, extracted from `findQuote`, with the same rule. The search runs when the transcript opens, not per item.
- The form stays mounted when the screen changes.

## Tests

| ID | Layer | Case | Criteria |
| --- | --- | --- | --- |
| TU-01 | Unit | First whole match after a cut one; missing excerpt | CA-09 |
| TW-01 | Interface | List, form, addresses, back, invalid address, text kept | CA-01, CA-02 |
| TW-02 | Interface | One open item, moving on with wrap-around, end of the review, failed save, undo, unsaved edit | CA-03 to CA-08 |
| TW-03 | Interface | Transcript with and without highlight, unconfirmed, Esc, focus | CA-09, CA-10 |
| M-01 | Browser | 360, 700, 1000, 1280 and 1920 px, light and dark, long text, contrast | CA-05, CA-10 to CA-13 |

Final check: `npm run typecheck`, `npm test`, `npm run build`, then the `sdd-run` workflow with review and QA only, using the fake Codex.

## Confirmed assumptions

- **P-1** Folded items do not show the excerpt. It always appears before an approval.
- **P-2** The owner or deadline excerpt only appears when it is not already part of the item's excerpt. While editing, it always appears.

## Out of scope

Deleting or renaming meetings, search, filters, custom shortcuts, a second language, and changes to the API or the analysis.
