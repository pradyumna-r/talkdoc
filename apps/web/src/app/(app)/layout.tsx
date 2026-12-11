import { Suspense } from "react";
import { AppShell } from "@/components/app-shell";

// Everything under here depends on the signed-in user and the URL, so it
// renders on the client behind a Suspense boundary.
export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <Suspense>
      <AppShell>{children}</AppShell>
    </Suspense>
  );
}
