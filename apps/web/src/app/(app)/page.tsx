"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Chat } from "@/components/chat";

function NewChat() {
  const q = useSearchParams().get("q") ?? "";
  const [chatId] = useState(() => crypto.randomUUID());
  return (
    <Chat
      key={chatId}
      chatId={chatId}
      initialInput={q}
      // Keep this component mounted (the answer is streaming) but give the chat its own URL.
      onFirstMessage={() => window.history.replaceState(null, "", `/chat/${chatId}`)}
    />
  );
}

export default function HomePage() {
  return (
    <Suspense>
      <NewChat />
    </Suspense>
  );
}
