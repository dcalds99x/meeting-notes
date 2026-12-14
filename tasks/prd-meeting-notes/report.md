# Report: meeting-notes

Date: 2026-12-14. Base: `a74a687`.

## Verdict

**Closed by the user's decision, with accepted caveats.** The automatic review did not approve it: both `sdd-run` runs ended in `changes_needed`. The changes made after the second run had no independent review.

| Review finding | Status |
| --- | --- |
| In "-R$ 15", quoting only "15" is accepted (CA-06, CA-08) | Accepted as a known limit, recorded in the spec |
| Meetings saved before the last fix show the excerpt as the AI wrote it (CA-06, CA-14) | Not applicable: none existed in the default folder |

## Criteria

- **CA-01 to CA-18, CA-20 and CA-21:** met, with the caveats above in CA-06, CA-08 and CA-14.
- **CA-19:** met, checked by the API tests and by requests in the second run.

## Checks on the final code

- `npm run typecheck`, `npm test` (112 tests) and `npm run build` passed.
- Browser (headless Edge) with the fake Codex: analysis, error, edit, approval, discard, manual item, copy, denied copy, damaged file, restart, keyboard focus and a 380 px screen. No failures.
- Real Codex with made-up texts in Portuguese and English: items of the three types, in the transcript's language, with confirmed excerpts.
- The real 5-minute limit was tested in the second run, before the last fixes. In the final code it was tested only with a shorter time.

## Beyond the spec

The automatic fix added a lock between processes (`src/server/lock.ts`), so two copies of the app on the same folder do not lose changes.
