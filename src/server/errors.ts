const ERRORS = {
  transcript_empty: [400, "Paste the transcript before analyzing."],
  transcript_too_long: [413, "The transcript is longer than 200,000 characters. Split the text and analyze each part."],
  title_empty: [400, "The item title cannot be empty."],
  meeting_title_empty: [400, "The meeting title cannot be empty."],
  task_only_field: [400, "Only tasks have an owner and a deadline."],
  invalid_request: [400, "The request has invalid fields."],
  forbidden_origin: [403, "Access is only allowed from this computer."],
  not_found: [404, "Address not found."],
  meeting_not_found: [404, "Meeting not found."],
  meeting_unreadable: [422, "This meeting's file is damaged and could not be read."],
  meeting_busy: [503, "Another copy of the app is changing this meeting. Try again."],
  item_not_found: [404, "Item not found."],
  codex_not_found: [502, "Codex CLI was not found. Install it with: npm install -g @openai/codex"],
  codex_unsupported: [
    502,
    "CODEX_BIN points to a format the app cannot run. Use an executable, a .js, .mjs or .cjs script, or the codex.cmd installed by npm.",
  ],
  codex_not_logged_in: [502, "Codex CLI is not signed in. Run “codex login” in a terminal and try again."],
  codex_timeout: [504, "Codex did not answer in time. Try again."],
  codex_invalid_output: [502, "Codex answered in an unexpected format. Try again."],
  codex_failed: [502, "Codex ended with an error. Try again."],
  internal: [500, "An unexpected server error occurred."],
} as const satisfies Record<string, readonly [number, string]>;

export class AppError extends Error {
  readonly status: number;

  constructor(
    readonly code: keyof typeof ERRORS,
    detail?: string,
  ) {
    const [status, message] = ERRORS[code];
    super(detail ? `${message} Details: ${detail}` : message);
    this.status = status;
  }
}
