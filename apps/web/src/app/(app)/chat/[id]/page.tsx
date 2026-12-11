"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Chat } from "@/components/chat";
import { Skeleton } from "@/components/ui/skeleton";
import { api, type ChatUIMessage } from "@/lib/api";

export default function ChatPage() {
  const { id } = useParams<{ id: string }>();
  const [messages, setMessages] = useState<ChatUIMessage[] | null>(null);

  useEffect(() => {
    let live = true;
    api<ChatUIMessage[]>(`/conversations/${id}/messages`)
      .then((m) => live && setMessages(m))
      .catch(() => live && setMessages([]));
    return () => {
      live = false;
    };
  }, [id]);

  if (!messages) return <Skeleton className="m-8 h-24" />;
  return <Chat key={id} chatId={id} initialMessages={messages} />;
}
