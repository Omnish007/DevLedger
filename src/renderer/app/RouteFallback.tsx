import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';

export function RouteFallback() {
    return (
        <div
            role="status"
            aria-label="Loading workspace view"
            className="mx-auto w-full max-w-[1120px] space-y-5 py-2"
        >
            <div className="flex items-center justify-between gap-4 border-b border-border/70 pb-4">
                <div className="space-y-2">
                    <Skeleton className="h-6 w-40" />
                    <Skeleton className="h-3.5 w-64" />
                </div>
                <Spinner className="size-4 text-muted-foreground" />
            </div>
            <div className="grid gap-3.5 sm:grid-cols-2">
                <Skeleton className="h-28 w-full rounded-xl" />
                <Skeleton className="h-28 w-full rounded-xl" />
            </div>
        </div>
    );
}

export function FatalStartupError({ message }: { message: string }) {
    return (
        <main className="grid h-full place-items-center bg-background p-8">
            <div className="max-w-lg rounded-lg border border-border bg-surface p-6">
                <h1 className="text-base font-semibold">Workspace could not start</h1>
                <p className="mt-2 text-sm text-muted-foreground">{message}</p>
                <Button className="mt-4" size="sm" onClick={() => window.location.reload()}>
                    Try again
                </Button>
            </div>
        </main>
    );
}
