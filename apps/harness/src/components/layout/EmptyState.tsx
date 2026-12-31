import type { ReactNode } from "react";
import { Card, CardContent } from "@/components/ui/card";

/** A friendly placeholder when a screen has nothing to show yet. */
export function EmptyState(props: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <Card className="max-w-xl">
      <CardContent className="space-y-2">
        <h3 className="font-semibold">{props.title}</h3>
        {props.children && <div className="text-sm leading-relaxed text-muted-foreground [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs">{props.children}</div>}
        {props.action && <div className="pt-2">{props.action}</div>}
      </CardContent>
    </Card>
  );
}
