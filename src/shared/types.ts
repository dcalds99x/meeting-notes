export const ITEM_TYPES = ["decision", "task", "question"] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

export const ITEM_STATUSES = ["pending", "approved", "discarded"] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

export type Evidence = {
  value: string;
  source: "transcript" | "manual";
  /** Excerpt that supports the value. Always null when source is "manual". */
  quote: string | null;
};

export type Item = {
  id: string;
  type: ItemType;
  status: ItemStatus;
  title: string;
  description: string;
  origin: "ai" | "manual";
  /** Null only for manual items. */
  quote: string | null;
  /** Whether the quote exists in the transcript. Null only for manual items. */
  confirmed: boolean | null;
  /** Always null outside tasks. */
  owner: Evidence | null;
  deadline: Evidence | null;
};

/** The only format of a meeting's id, which is also its file name and its address. */
export const MEETING_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export type Meeting = {
  version: 1;
  id: string;
  title: string;
  createdAt: string;
  transcript: string;
  items: Item[];
};

export type MeetingList = {
  meetings: Pick<Meeting, "id" | "title" | "createdAt">[];
  unreadable: string[];
};

export type NewItem = {
  type: ItemType;
  title: string;
  description?: string;
  owner?: string | null;
  deadline?: string | null;
};

export type ItemPatch = Partial<Omit<NewItem, "type">> & { status?: ItemStatus };

export type ApiError = { code: string; message: string };

export const MAX_TRANSCRIPT_LENGTH = 200_000;

/** Counts Unicode characters. `length` would count an emoji twice. */
export function countCharacters(text: string): number {
  let count = 0;
  for (const _character of text) count++;
  return count;
}
