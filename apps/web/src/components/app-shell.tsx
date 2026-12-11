"use client";

import { FileTextIcon, LogOutIcon, MessageSquareIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { useConversations } from "@/hooks/use-data";
import { authClient } from "@/lib/auth-client";

export function AppShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { data: session, isPending } = authClient.useSession();
  const { conversations } = useConversations(!!session);

  useEffect(() => {
    if (!isPending && !session) router.replace("/sign-in");
  }, [isPending, session, router]);

  if (isPending || !session) {
    return (
      <div className="flex h-screen items-center justify-center">
        <Skeleton className="h-8 w-48" />
      </div>
    );
  }

  return (
    <div className="flex h-screen overflow-hidden">
      <aside className="hidden w-64 shrink-0 flex-col border-r bg-muted/30 md:flex">
        <div className="flex items-center justify-between px-4 py-3">
          <Link href="/" className="font-semibold tracking-tight">
            TalkDoc
          </Link>
          <Button variant="ghost" size="icon-sm" aria-label="New chat" render={<Link href="/" />}>
            <PlusIcon />
          </Button>
        </div>
        <nav className="flex flex-col gap-0.5 px-2">
          <NavLink href="/documents" active={pathname.startsWith("/documents")} icon={<FileTextIcon />}>
            Documents
          </NavLink>
        </nav>
        <Separator className="my-3" />
        <p className="px-4 pb-1 text-xs font-medium text-muted-foreground">Chats</p>
        <nav className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-2">
          {conversations?.map((c) => (
            <NavLink key={c.id} href={`/chat/${c.id}`} active={pathname === `/chat/${c.id}`} icon={<MessageSquareIcon />}>
              {c.title}
            </NavLink>
          ))}
          {conversations?.length === 0 && <p className="px-2 text-sm text-muted-foreground">No chats yet.</p>}
        </nav>
        <div className="flex items-center justify-between border-t px-4 py-3 text-sm">
          <span className="truncate text-muted-foreground">{session.user.email}</span>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Sign out"
            onClick={async () => {
              await authClient.signOut();
              router.replace("/sign-in");
            }}
          >
            <LogOutIcon />
          </Button>
        </div>
      </aside>
      <main className="flex min-w-0 flex-1 flex-col">{children}</main>
    </div>
  );
}

function NavLink({
  href,
  active,
  icon,
  children,
}: {
  href: string;
  active: boolean;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-sm [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground ${
        active ? "bg-muted font-medium" : "hover:bg-muted/60"
      }`}
    >
      {icon}
      <span className="truncate">{children}</span>
    </Link>
  );
}
