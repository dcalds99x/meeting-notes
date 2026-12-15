# Report: redesign-ui

Date: 2026-12-14. Base: `935e597`. Run: `wfr_070c1898-be08-4739-a142-0116c2e54406`.

## Verdict

**Approved** by the independent review and the browser QA, after one fix round. The minor findings were fixed afterwards and did not go through another independent review.

## Blocking findings, fixed and rechecked

| Finding | Criteria |
| --- | --- |
| A save that answered late could close a newer edit of the same item | CA-08 |
| A malformed address such as `#/../meetings` left a blank screen | CA-02 |
| A deadline excerpt was hidden when the item's excerpt had it only as a cut match | P-2 |
| The notice of a finished analysis took focus behind the full-screen transcript | CA-10, CA-13 |
| Reopening a long, partly reviewed meeting left the pending item below the screen | CA-12 |
| An open form and "Copy approved" were highlighted at the same time | CA-06 |

## Minor findings, fixed afterwards

- Keyboard focus returns to the pressed control when saving fails.
- An analysis that fails while the user is on another screen shows a notice there.
- The error of an earlier attempt no longer stays after opening "Edit" (found while checking the first one).

## Checks on the final code

- `npm run typecheck`, `npm test` (136 tests) and `npm run build` pass.
- QA in Chromium, with a fake Codex: 360 to 1920 px, light and dark. No sideways scroll. Lowest contrast measured: 5.37:1 in text, 3.37:1 in field borders.
- The focus fix was also checked in Edge with failing requests.

## Not covered

- The redesign was not run with the real Codex. The call to Codex and its prompt did not change.
- The QA did not assess the README (CA-14).
