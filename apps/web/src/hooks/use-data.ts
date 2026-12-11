"use client";

import { useCallback, useEffect, useState } from "react";
import { api, isProcessing, type Conversation, type DocumentDetail, type DocumentSummary } from "@/lib/api";

const REFRESH = "talkdoc:refresh";

/** Tell every list on the page to refetch (after an upload, delete or new chat). */
export const refreshData = () => window.dispatchEvent(new Event(REFRESH));

function useFetch<T>(path: string | null, pollWhile?: (data: T) => boolean) {
  const [data, setData] = useState<T | undefined>();
  const [error, setError] = useState<Error | null>(null);

  const load = useCallback(async () => {
    if (!path) return;
    try {
      setData(await api<T>(path));
      setError(null);
    } catch (e) {
      setError(e as Error);
    }
  }, [path]);

  useEffect(() => {
    void load();
    window.addEventListener(REFRESH, load);
    return () => window.removeEventListener(REFRESH, load);
  }, [load]);

  const polling = data !== undefined && !!pollWhile?.(data);
  useEffect(() => {
    if (!polling) return;
    const t = setInterval(load, 2500);
    return () => clearInterval(t);
  }, [polling, load]);

  return { data, error, reload: load };
}

export function useConversations(enabled = true) {
  const { data } = useFetch<Conversation[]>(enabled ? "/conversations" : null);
  return { conversations: data };
}

export function useDocuments() {
  const { data, error, reload } = useFetch<DocumentSummary[]>("/documents", (docs) =>
    docs.some((d) => isProcessing(d.pending?.status)),
  );
  return { documents: data, error, reload };
}

export function useDocument(id: string) {
  return useFetch<DocumentDetail>(`/documents/${id}`, (d) => isProcessing(d.pending?.status));
}

export function useSuggestions() {
  return useFetch<{ title: string; question: string }[]>("/documents/suggestions").data;
}
