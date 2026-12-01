"use client";

import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import {
  createJourneyStore,
  signatureFrom,
  type JourneySnapshot,
  type JourneyStore,
} from "@/lib/journeyEntriesStore";
import { supabase } from "@/lib/supabase";

const noopSubscribe = () => () => {};

export type JourneyEntry = {
  id: string;
  gameTitle: string;
  gameSlug?: string;
  dayLabel: string;
  status: string;
  weekDay: string;
  date: string;
  title?: string;
  notes: string;
  highlight?: string;
  threadsUrl?: string;
  tags: string[];
  playedMinutes: number;
  createdAt: string;
  updatedAt: string;
};

export type JourneyEntryInput = Omit<
  JourneyEntry,
  "id" | "createdAt" | "updatedAt"
>;

function normalizeTags(tags: unknown) {
  if (!Array.isArray(tags)) return [];

  return tags
    .map((tag) => String(tag).trim())
    .filter(Boolean)
    .slice(0, 8);
}

function normalizeNotes(value: string) {
  return value.replace(/\r\n/g, "\n").trim();
}

function mapDatabaseEntry(entry: Record<string, unknown>): JourneyEntry {
  return {
    id: String(entry.id || ""),
    gameTitle: String(entry.gameTitle || ""),
    gameSlug: String(entry.gameSlug || ""),
    dayLabel: String(entry.dayLabel || ""),
    status: String(entry.status || ""),
    weekDay: String(entry.weekDay || ""),
    date: String(entry.date || ""),
    title: String(entry.title || ""),
    notes: normalizeNotes(String(entry.notes || "")),
    highlight: String(entry.highlight || ""),
    threadsUrl: String(entry.threadsUrl || ""),
    tags: normalizeTags(entry.tags),
    playedMinutes: Number(entry.playedMinutes || 0),
    createdAt: String(entry.createdAt || ""),
    updatedAt: String(entry.updatedAt || ""),
  };
}

function normalizeInput(input: JourneyEntryInput): JourneyEntryInput {
  return {
    gameTitle: input.gameTitle.trim(),
    gameSlug: input.gameSlug?.trim() || "",
    dayLabel: input.dayLabel.trim(),
    status: input.status.trim(),
    weekDay: input.weekDay.trim(),
    date: input.date.trim(),
    title: input.title?.trim() || "",
    notes: normalizeNotes(input.notes),
    highlight: input.highlight?.trim() || "",
    threadsUrl: input.threadsUrl?.trim() || "",
    tags: normalizeTags(input.tags),
    playedMinutes: Number(input.playedMinutes || 0),
  };
}

function sortEntries(entries: JourneyEntry[]) {
  return [...entries].sort((a, b) => {
    const dateDifference =
      new Date(b.date).getTime() -
      new Date(a.date).getTime();

    return (
      dateDifference ||
      new Date(b.createdAt).getTime() -
        new Date(a.createdAt).getTime()
    );
  });
}

async function requestAdminJourney<T>(
  method: "POST" | "PATCH" | "DELETE",
  body: unknown
) {
  const response = await fetch("/admin/api/jornada", {
    method,
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    throw new Error(
      payload?.error ||
        "Não foi possível salvar a anotação da Jornada."
    );
  }

  return payload as T;
}

// Só as colunas que mapDatabaseEntry usa (hoje, todas as da tabela), em vez de select("*").
const JOURNEY_COLUMNS =
  "id,gameTitle,gameSlug,dayLabel,status,weekDay,date,title,notes,highlight,threadsUrl,tags,playedMinutes,createdAt,updatedAt";

let journeyStore: JourneyStore<JourneyEntry> | null = null;

/** Uma única fonte da Jornada por aba, compartilhada por todos os componentes. */
function getJourneyStore() {
  journeyStore ??= createJourneyStore<JourneyEntry>({
    async fetchRows() {
      const { data, error } = await supabase
        .from("journey_entries")
        .select(JOURNEY_COLUMNS)
        .order("date", { ascending: false });
      if (error) throw error;
      return (data ?? []) as unknown as Record<string, unknown>[];
    },
    async fetchSignature() {
      const { data, count, error } = await supabase
        .from("journey_entries")
        .select("updatedAt", { count: "exact" })
        .order("updatedAt", { ascending: false, nullsFirst: false })
        .limit(1);
      if (error) throw error;
      return signatureFrom(count ?? 0, data?.[0]?.updatedAt);
    },
    subscribeRealtime(handlers) {
      const channel = supabase
        .channel("rumo-a-conquista-journey-entries-live")
        .on("postgres_changes", { event: "*", schema: "public", table: "journey_entries" }, () => handlers.onChange())
        .on("system", {}, (message: { status?: string; extension?: string }) => {
          if (message?.extension !== "postgres_changes") return;
          if (message.status === "ok") {
            handlers.onReady();
            return;
          }
          // Tabela fora da publicação do Realtime: o canal nunca receberia nada. Fecha e fica no polling.
          handlers.onUnavailable();
          void supabase.removeChannel(channel);
        })
        .subscribe((status) => {
          if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") handlers.onUnavailable();
        });
      return () => void supabase.removeChannel(channel);
    },
    mapRows: (rows) => sortEntries(rows.map(mapDatabaseEntry)),
    isVisible: () => document.visibilityState !== "hidden",
    onVisibilityChange(listener) {
      document.addEventListener("visibilitychange", listener);
      return () => document.removeEventListener("visibilitychange", listener);
    },
    now: () => Date.now(),
    setTimer: (callback, ms) => window.setTimeout(callback, ms),
    clearTimer: (handle) => window.clearTimeout(handle as number),
    onError: (error) => console.error("Erro carregando jornada:", error),
  });
  return journeyStore;
}

const EMPTY_SNAPSHOT: JourneySnapshot<JourneyEntry> = { entries: [], isLoaded: false };

export function useJourneyEntries(initialRows?: Record<string, unknown>[] | null) {
  const store = typeof window === "undefined" ? null : getJourneyStore();
  // Dados do servidor: valem para a primeira renderização e só alimentam a aba se ela ainda não tiver nada.
  const [serverSnapshot] = useState<JourneySnapshot<JourneyEntry>>(() =>
    initialRows ? { entries: sortEntries(initialRows.map(mapDatabaseEntry)), isLoaded: true } : EMPTY_SNAPSHOT
  );
  if (store && initialRows) store.seed(initialRows);

  const { entries, isLoaded } = useSyncExternalStore(
    store ? store.subscribe : noopSubscribe,
    store ? store.getSnapshot : () => serverSnapshot,
    () => serverSnapshot
  );

  const latestEntries = useMemo(
    () => sortEntries(entries).slice(0, 7),
    [entries]
  );

  const addEntry = useCallback(
    async (input: JourneyEntryInput) => {
      const normalizedInput = normalizeInput(input);

      const payload =
        await requestAdminJourney<{
          entry: Record<string, unknown>;
        }>("POST", normalizedInput);

      const entry = mapDatabaseEntry(payload.entry);

      getJourneyStore().mutate((current) =>
        sortEntries([entry, ...current])
      );

      return entry;
    },
    []
  );

  const updateEntry = useCallback(
    async (
      entryId: string,
      input: JourneyEntryInput
    ) => {
      const normalizedInput = normalizeInput(input);

      const payload =
        await requestAdminJourney<{
          entry: Record<string, unknown>;
        }>("PATCH", {
          id: entryId,
          entry: normalizedInput,
        });

      const updatedEntry =
        mapDatabaseEntry(payload.entry);

      getJourneyStore().mutate((current) =>
        sortEntries(
          current.map((entry) =>
            entry.id === entryId
              ? updatedEntry
              : entry
          )
        )
      );

      return updatedEntry;
    },
    []
  );

  const removeEntry = useCallback(
    async (entryId: string) => {
      await requestAdminJourney("DELETE", {
        id: entryId,
      });

      getJourneyStore().mutate((current) =>
        current.filter(
          (entry) => entry.id !== entryId
        )
      );
    },
    []
  );

  const clearEntries = useCallback(async () => {
    await requestAdminJourney("DELETE", {
      all: true,
    });

    getJourneyStore().mutate(() => []);
  }, []);

  return {
    entries,
    latestEntries,
    isLoaded,
    addEntry,
    updateEntry,
    removeEntry,
    clearEntries,
  };
}
