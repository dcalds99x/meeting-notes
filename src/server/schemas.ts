import { Ajv } from "ajv";
import { ITEM_STATUSES, ITEM_TYPES, type Evidence, type Item, type ItemType, type Meeting } from "../shared/types";

const object = (properties: Record<string, object>, required = Object.keys(properties)) => ({
  type: "object",
  additionalProperties: false,
  required,
  properties,
});
const string = { type: "string" };
const nullableString = { type: ["string", "null"] };
const type = { type: "string", enum: [...ITEM_TYPES] };
const status = { type: "string", enum: [...ITEM_STATUSES] };
const orNull = (schema: object) => ({ anyOf: [schema, { type: "null" }] });

const suggestion = orNull(object({ value: string, quote: string }));

export type AiItem = {
  type: ItemType;
  title: string;
  description: string;
  quote: string;
  owner: { value: string; quote: string } | null;
  deadline: { value: string; quote: string } | null;
};

/** Sent to Codex through --output-schema and used again to check its answer. */
export const aiOutputSchema = object({
  items: {
    type: "array",
    items: object({ type, title: string, description: string, quote: string, owner: suggestion, deadline: suggestion }),
  },
});

const evidence = orNull(
  object({ value: string, source: { type: "string", enum: ["transcript", "manual"] }, quote: nullableString }),
);

const meetingSchema = object({
  version: { const: 1 },
  id: string,
  title: string,
  createdAt: string,
  transcript: string,
  items: {
    type: "array",
    items: object({
      id: string,
      type,
      status,
      title: string,
      description: string,
      origin: { type: "string", enum: ["ai", "manual"] },
      quote: nullableString,
      confirmed: { type: ["boolean", "null"] },
      owner: evidence,
      deadline: evidence,
    }),
  },
});

export const createMeetingBody = object({ title: string, transcript: string }, ["transcript"]);
export const createItemBody = object(
  { type, title: string, description: string, owner: nullableString, deadline: nullableString },
  ["type", "title"],
);
export const patchMeetingBody = object({ title: string });
export const patchItemBody = {
  ...object({ status, title: string, description: string, owner: nullableString, deadline: nullableString }, []),
  minProperties: 1,
};

const ajv = new Ajv({ allowUnionTypes: true });
export const isAiOutput = ajv.compile<{ items: AiItem[] }>(aiOutputSchema);
const hasMeetingShape = ajv.compile<Meeting>(meetingSchema);

const isBlank = (text: string | null) => text === null || text.trim() === "";

/** Checks the rules a saved file must follow beyond the type of each field. */
export function isMeeting(data: unknown): data is Meeting {
  return (
    hasMeetingShape(data) &&
    !isBlank(data.title) &&
    new Set(data.items.map(({ id }) => id)).size === data.items.length &&
    data.items.every(isConsistentItem)
  );
}

function isConsistentItem(item: Item): boolean {
  if (isBlank(item.id) || isBlank(item.title)) return false;
  if (item.type !== "task" && (item.owner || item.deadline)) return false;
  if (![item.owner, item.deadline].every((evidence) => isConsistentEvidence(evidence, item.origin))) return false;
  if (item.origin === "manual") return item.quote === null && item.confirmed === null;
  // The AI may answer with an empty quote, but it is never confirmed.
  return item.quote !== null && item.confirmed !== null && !(item.confirmed && isBlank(item.quote));
}

function isConsistentEvidence(evidence: Evidence | null, origin: Item["origin"]): boolean {
  if (!evidence) return true;
  if (isBlank(evidence.value)) return false;
  return evidence.source === "manual" ? evidence.quote === null : origin === "ai" && !isBlank(evidence.quote);
}
