import type { ApiError, ItemPatch, Meeting, MeetingList, NewItem } from "../shared/types";

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("Could not reach the local server. Check that the app is running.");
  }
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error((data as ApiError | null)?.message ?? "An unexpected error occurred.");
  return data as T;
}

export const api = {
  list: () => request<MeetingList>("GET", "/api/meetings"),
  get: (id: string) => request<Meeting>("GET", `/api/meetings/${id}`),
  analyze: (title: string, transcript: string) => request<Meeting>("POST", "/api/meetings", { title, transcript }),
  rename: (id: string, title: string) => request<Meeting>("PATCH", `/api/meetings/${id}`, { title }),
  remove: (id: string) => request<null>("DELETE", `/api/meetings/${id}`),
  addItem: (id: string, item: NewItem) => request<Meeting>("POST", `/api/meetings/${id}/items`, item),
  patchItem: (id: string, itemId: string, patch: ItemPatch) =>
    request<Meeting>("PATCH", `/api/meetings/${id}/items/${itemId}`, patch),
};

export const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));
