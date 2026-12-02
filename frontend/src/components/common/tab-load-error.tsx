import { useRouter } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

export function TabLoadError() {
  const router = useRouter();
  return (
    <Card size="flush" className="h-full">
      <div role="alert" className="flex items-center gap-3 p-4 text-sm">
        <span className="text-destructive">Could not load this view.</span>
        <Button variant="outline" size="sm" onClick={() => void router.invalidate()}>
          Retry
        </Button>
      </div>
    </Card>
  );
}
