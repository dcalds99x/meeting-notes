# Report: rename and delete meetings

Review run: `sdd-run`, slug `manage-meetings`, base `0f38532`.

## Result

The review found one blocking problem and five minor ones. Four of the minor ones were fixed during the review rounds, and the rest were fixed afterwards:

| Finding | Fix | Test |
| --- | --- | --- |
| A delete answered while a change of address was not yet handled went to the list and discarded an unsaved form without asking (CA-03) | The list opens only when both the screen on view and the address show the deleted meeting. Otherwise the hashchange handler asks first and then opens the list | TW-05 "still asks about unsaved changes when a deletion is answered during a pending address change". It fails without the fix |
| A slow delete replaced the meeting the user had opened since | Same rule: only the notice is shown | TW-05 "keeps the meeting the user opened when a deletion is answered later" |
| A slow rename changed the title of another meeting | The title changes only on the meeting with the renamed id | TW-04 |
| Focus dropped to the page after a failed delete | Focus returns to Delete | TW-05 "keeps the meeting open with the error when deleting fails" |
| Esc did not cancel from the Save and Cancel buttons | Esc is handled on the whole form | TW-04 "cancels with Esc from the Save and Cancel buttons" |
| The CA-09 test accepted any order | A new test holds the delete with the lock until an item change and a rename are queued behind it, then requires 404 "Meeting not found." for both and no file | TI-06 "fails the changes queued behind a delete with “Meeting not found.”" |

## Checks

- `npm run typecheck`: pass
- `npm test`: 150 passed
- `npm run build`: pass
- `npm run screenshots`: rewrote the five images in `docs/images`
