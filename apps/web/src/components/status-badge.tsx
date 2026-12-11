import { Loader2Icon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { isProcessing, STATUS_LABEL, type Version } from "@/lib/api";

export function StatusBadge({ version, prefix }: { version: Version; prefix?: string }) {
  const label = `${prefix ? `${prefix}: ` : ""}${STATUS_LABEL[version.status]}`;
  if (version.status === "failed") return <Badge variant="destructive">{label}</Badge>;
  if (isProcessing(version.status))
    return (
      <Badge variant="secondary">
        <Loader2Icon className="animate-spin" />
        {label}
      </Badge>
    );
  return <Badge variant="outline">{label}</Badge>;
}
