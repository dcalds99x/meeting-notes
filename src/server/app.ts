import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { checkDeadline, checkOwner, findQuote, toSearchable, type Searchable } from "../shared/evidence";
import {
  countCharacters,
  MAX_TRANSCRIPT_LENGTH,
  type Evidence,
  type Item,
  type ItemPatch,
  type Meeting,
  type NewItem,
} from "../shared/types";
import { analyzeTranscript } from "./codex";
import { AppError } from "./errors";
import { createItemBody, createMeetingBody, patchItemBody, patchMeetingBody, type AiItem } from "./schemas";
import { MeetingStore } from "./store";

export type AppOptions = { dataDir: string; webDir?: string; codexTimeoutMs?: number };

export const HOST = "127.0.0.1";
const CODEX_TIMEOUT_MS = 5 * 60_000;

export function buildApp({ dataDir, webDir, codexTimeoutMs = CODEX_TIMEOUT_MS }: AppOptions): FastifyInstance {
  const store = new MeetingStore(dataDir);
  const app = Fastify({
    bodyLimit: 4 * 1024 * 1024, // fits the longest transcript even when fully escaped
    // Fastify's defaults drop unknown fields and convert types; here both must be refused.
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false, allowUnionTypes: true } },
  });

  app.addHook("onRequest", async (request) => {
    if (!isLocalRequest(request.headers.host, request.headers.origin)) throw new AppError("forbidden_origin");
  });

  app.setErrorHandler((error: Error & { statusCode?: number }, _request, reply) => {
    let known: AppError;
    if (error instanceof AppError) known = error;
    else if (error.statusCode && error.statusCode < 500) known = new AppError("invalid_request");
    else {
      console.error(error);
      known = new AppError("internal");
    }
    return reply.status(known.status).send({ code: known.code, message: known.message });
  });
  app.setNotFoundHandler(() => {
    throw new AppError("not_found");
  });

  app.get("/api/meetings", () => store.list());

  app.get<{ Params: { id: string } }>("/api/meetings/:id", (request) => store.get(request.params.id));

  app.post<{ Body: { title?: string; transcript: string } }>(
    "/api/meetings",
    { schema: { body: createMeetingBody } },
    async (request, reply) => {
      const { title = "", transcript } = request.body;
      if (transcript.trim() === "") throw new AppError("transcript_empty");
      if (countCharacters(transcript) > MAX_TRANSCRIPT_LENGTH) throw new AppError("transcript_too_long");

      const found = await analyzeTranscript(transcript, codexTimeoutMs);
      const source = toSearchable(transcript);
      const now = new Date();
      const meeting: Meeting = {
        version: 1,
        id: randomUUID(),
        title: title.trim() || `Meeting on ${now.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}`,
        createdAt: now.toISOString(),
        transcript,
        items: found.map((item) => fromAi(source, item)),
      };
      await store.save(meeting);
      return reply.status(201).send(meeting);
    },
  );

  app.patch<{ Params: { id: string }; Body: { title: string } }>(
    "/api/meetings/:id",
    { schema: { body: patchMeetingBody } },
    (request) => {
      const title = request.body.title.trim();
      if (title === "") throw new AppError("meeting_title_empty");
      return store.update(request.params.id, (meeting) => void (meeting.title = title));
    },
  );

  app.delete<{ Params: { id: string } }>("/api/meetings/:id", async (request, reply) => {
    await store.remove(request.params.id);
    return reply.status(204).send();
  });

  app.post<{ Params: { id: string }; Body: NewItem }>(
    "/api/meetings/:id/items",
    { schema: { body: createItemBody } },
    async (request, reply) => {
      const item = fromUser(request.body);
      const meeting = await store.update(request.params.id, ({ items }) => void items.push(item));
      return reply.status(201).send(meeting);
    },
  );

  app.patch<{ Params: { id: string; itemId: string }; Body: ItemPatch }>(
    "/api/meetings/:id/items/:itemId",
    { schema: { body: patchItemBody } },
    (request) =>
      store.update(request.params.id, ({ items }) => {
        const item = items.find(({ id }) => id === request.params.itemId);
        if (!item) throw new AppError("item_not_found");
        applyPatch(item, request.body);
      }),
  );

  if (webDir && existsSync(webDir)) app.register(fastifyStatic, { root: webDir });
  return app;
}

/** Blocks other sites from reaching the API through the user's browser (including DNS rebinding). */
function isLocalRequest(host: string | undefined, origin: string | undefined): boolean {
  if (!host || !/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(host)) return false;
  return origin === undefined || origin.toLowerCase() === `http://${host.toLowerCase()}`;
}

function fromAi(transcript: Searchable, item: AiItem): Item {
  const isTask = item.type === "task";
  const excerpt = findQuote(transcript, item.quote);
  return {
    id: randomUUID(),
    type: item.type,
    status: "pending",
    title: item.title.trim(),
    description: item.description.trim(),
    origin: "ai",
    quote: excerpt ?? item.quote,
    confirmed: excerpt !== null,
    owner: isTask ? checkOwner(transcript, item.owner) : null,
    deadline: isTask ? checkDeadline(transcript, item.deadline) : null,
  };
}

function fromUser(input: NewItem): Item {
  const item: Item = {
    id: randomUUID(),
    type: input.type,
    status: "pending",
    title: "",
    description: "",
    origin: "manual",
    quote: null,
    confirmed: null,
    owner: null,
    deadline: null,
  };
  const { type: _type, ...fields } = input;
  applyPatch(item, fields);
  return item;
}

function applyPatch(item: Item, patch: ItemPatch): void {
  if (item.type !== "task" && (patch.owner !== undefined || patch.deadline !== undefined)) {
    throw new AppError("task_only_field");
  }
  if (patch.title !== undefined) {
    const title = patch.title.trim();
    if (title === "") throw new AppError("title_empty");
    item.title = title;
  }
  if (patch.description !== undefined) item.description = patch.description.trim();
  if (patch.status !== undefined) item.status = patch.status;
  if (patch.owner !== undefined) item.owner = editEvidence(item.owner, patch.owner);
  if (patch.deadline !== undefined) item.deadline = editEvidence(item.deadline, patch.deadline);
}

/** A value changed by the user is no longer backed by the AI's quote. */
function editEvidence(current: Evidence | null, next: string | null): Evidence | null {
  const value = next?.trim() ?? "";
  if (value === "") return null;
  return value === current?.value ? current : { value, source: "manual", quote: null };
}
