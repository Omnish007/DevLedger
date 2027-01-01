import { Skeleton } from '@/components/ui/skeleton';

/** Exact VS Code/Obsidian tree silhouette shown while Explorer folders & notes hydrate. */
export function NotesExplorerSkeleton() {
    return (
        <div
            role="status"
            aria-label="Loading notes explorer"
            className="min-h-0 flex-1 space-y-3 px-2.5 py-2.5"
        >
            <div className="space-y-1.5">
                <Skeleton className="ml-1 h-3 w-16 rounded-sm" />
                <div className="flex h-7 items-center gap-2 pl-5 pr-2">
                    <Skeleton className="size-3 rounded-sm" />
                    <Skeleton className="h-3 w-36 rounded-sm" />
                </div>
                <div className="flex h-7 items-center gap-2 pl-5 pr-2">
                    <Skeleton className="size-3 rounded-sm" />
                    <Skeleton className="h-3 w-28 rounded-sm" />
                </div>
            </div>
            <div className="space-y-1.5 pt-1">
                <Skeleton className="ml-1 h-3 w-20 rounded-sm" />
                <div className="flex h-7 items-center gap-1.5 px-1.5">
                    <Skeleton className="size-3 rounded-sm" />
                    <Skeleton className="size-3.5 rounded-sm" />
                    <Skeleton className="h-3 w-28 rounded-sm" />
                </div>
                <div className="space-y-1.5 border-l border-border/50 ml-3 pl-2">
                    <div className="flex h-7 items-center gap-1.5 pr-2">
                        <Skeleton className="size-3 rounded-sm" />
                        <Skeleton className="size-3.5 rounded-sm" />
                        <Skeleton className="h-3 w-24 rounded-sm" />
                    </div>
                    <div className="flex h-7 items-center gap-2 pl-5 pr-2">
                        <Skeleton className="size-3 rounded-sm" />
                        <Skeleton className="h-3 w-40 rounded-sm" />
                    </div>
                    <div className="flex h-7 items-center gap-2 pl-5 pr-2">
                        <Skeleton className="size-3 rounded-sm" />
                        <Skeleton className="h-3 w-32 rounded-sm" />
                    </div>
                </div>
                <div className="flex h-7 items-center gap-1.5 px-1.5">
                    <Skeleton className="size-3 rounded-sm" />
                    <Skeleton className="size-3.5 rounded-sm" />
                    <Skeleton className="h-3 w-24 rounded-sm" />
                </div>
            </div>
        </div>
    );
}

/** Exact flat note-card skeleton matching NoteListCard height and metadata slots. */
export function NotesListSkeleton({ count = 5 }: { count?: number }) {
    return (
        <div role="status" aria-label="Loading notes" className="min-h-0 flex-1 space-y-2.5 px-3 py-2.5">
            {Array.from({ length: count }).map((_, index) => (
                <div
                    key={index}
                    className="flex h-[106px] flex-col justify-between rounded-xl border border-border/65 bg-card/70 px-3.5 py-2.5"
                >
                    <div className="space-y-2">
                        <div className="flex items-center justify-between gap-3">
                            <Skeleton className="h-3.5 w-3/5 rounded-sm" />
                            <Skeleton className="h-3 w-10 rounded-sm" />
                        </div>
                        <Skeleton className="h-3 w-full rounded-sm" />
                        <Skeleton className="h-3 w-4/5 rounded-sm" />
                    </div>
                    <div className="flex items-center justify-between">
                        <Skeleton className="h-4.5 w-24 rounded-md" />
                        <Skeleton className="h-3 w-12 rounded-sm" />
                    </div>
                </div>
            ))}
        </div>
    );
}

/** Exact full editor skeleton matching header, toolbar, title, prose lines, and status bar. */
export function NotesEditorSkeleton() {
    return (
        <div
            role="status"
            aria-label="Loading note editor"
            className="flex h-full min-h-0 flex-1 flex-col bg-card"
        >
            <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-border/75 px-5 sm:px-6">
                <div className="flex items-center gap-2">
                    <Skeleton className="size-3.5 rounded-sm" />
                    <Skeleton className="h-3.5 w-16 rounded-sm" />
                    <Skeleton className="h-3 w-3 rounded-sm opacity-40" />
                    <Skeleton className="h-3.5 w-44 rounded-sm" />
                </div>
                <div className="flex items-center gap-1.5">
                    <Skeleton className="h-7 w-36 rounded-md" />
                    <Skeleton className="h-7 w-20 rounded-md" />
                    <Skeleton className="size-7 rounded-md" />
                </div>
            </div>
            <div className="flex h-10 shrink-0 items-center justify-between border-b border-border/70 bg-surface-subtle/50 px-5 sm:px-6">
                <div className="flex items-center gap-1">
                    {Array.from({ length: 7 }).map((_, i) => (
                        <Skeleton key={i} className="size-7 rounded-md" />
                    ))}
                </div>
                <div className="flex items-center gap-1.5">
                    <Skeleton className="h-7 w-20 rounded-md" />
                    <Skeleton className="size-7 rounded-md" />
                </div>
            </div>
            <div className="min-h-0 flex-1 overflow-hidden px-6 py-8 sm:pl-12 sm:pr-10">
                <div className="max-w-[760px] space-y-6">
                    <div className="space-y-2.5">
                        <Skeleton className="h-8 w-3/5 rounded-md" />
                        <Skeleton className="h-3 w-40 rounded-sm" />
                    </div>
                    <div className="h-px w-full bg-border/60" />
                    <div className="space-y-2.5">
                        <Skeleton className="h-4 w-full rounded-sm" />
                        <Skeleton className="h-4 w-11/12 rounded-sm" />
                        <Skeleton className="h-4 w-4/5 rounded-sm" />
                    </div>
                    <div className="rounded-lg border border-border/60 bg-surface-subtle/40 p-4 space-y-2">
                        <Skeleton className="h-3.5 w-2/5 rounded-sm" />
                        <Skeleton className="h-3.5 w-5/6 rounded-sm" />
                    </div>
                    <div className="space-y-2.5">
                        <Skeleton className="h-4 w-10/12 rounded-sm" />
                        <Skeleton className="h-4 w-full rounded-sm" />
                        <Skeleton className="h-4 w-2/3 rounded-sm" />
                    </div>
                </div>
            </div>
            <div className="flex h-8 shrink-0 items-center justify-between border-t border-border/70 px-5 sm:px-6">
                <Skeleton className="h-3 w-36 rounded-sm" />
                <Skeleton className="h-3 w-24 rounded-sm" />
            </div>
        </div>
    );
}

/** Exact search result list skeleton matching SearchResultsList cards. */
export function SearchResultsSkeleton({ count = 4 }: { count?: number }) {
    return (
        <div
            role="status"
            aria-label="Searching workspace"
            className="divide-y divide-border/70 rounded-xl border border-border bg-card"
        >
            {Array.from({ length: count }).map((_, i) => (
                <div key={i} className="space-y-2 px-4 py-3.5">
                    <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                            <Skeleton className="size-4 rounded-sm" />
                            <Skeleton className="h-4 w-52 rounded-sm" />
                            <Skeleton className="h-4 w-14 rounded-md" />
                        </div>
                        <Skeleton className="h-3 w-16 rounded-sm" />
                    </div>
                    <Skeleton className="h-3.5 w-11/12 rounded-sm" />
                    <Skeleton className="h-3 w-3/5 rounded-sm" />
                </div>
            ))}
        </div>
    );
}

/** Exact MCP settings panel skeleton matching grouped hairline sections. */
export function McpSettingsSkeleton() {
    return (
        <div role="status" aria-label="Loading MCP gateway settings" className="space-y-6">
            <div className="settings-group">
                <div className="settings-row">
                    <div className="space-y-1.5">
                        <Skeleton className="h-3.5 w-44 rounded-sm" />
                        <Skeleton className="h-3 w-72 max-w-full rounded-sm" />
                    </div>
                    <div className="flex gap-2">
                        <Skeleton className="h-8 w-24 rounded-md" />
                        <Skeleton className="h-8 w-20 rounded-md" />
                    </div>
                </div>
            </div>
            <div className="settings-group">
                <div className="settings-row">
                    <Skeleton className="h-8 flex-1 rounded-md" />
                    <Skeleton className="h-8 w-28 rounded-md" />
                    <Skeleton className="h-8 w-36 rounded-md" />
                    <Skeleton className="h-8 w-24 rounded-md" />
                </div>
            </div>
            <div className="settings-group divide-y divide-border/70">
                {Array.from({ length: 2 }).map((_, i) => (
                    <div key={i} className="settings-row">
                        <div className="space-y-1.5">
                            <Skeleton className="h-3.5 w-44 rounded-sm" />
                            <Skeleton className="h-3 w-64 rounded-sm" />
                        </div>
                        <Skeleton className="h-7 w-16 rounded-md" />
                    </div>
                ))}
            </div>
        </div>
    );
}

/** Exact row skeleton matching custom & built-in template lists. */
export function TemplatesSettingsSkeleton({ count = 3 }: { count?: number }) {
    return (
        <div role="status" aria-label="Loading templates" className="divide-y divide-border/70">
            {Array.from({ length: count }).map((_, i) => (
                <div key={i} className="settings-row">
                    <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-center gap-2">
                            <Skeleton className="h-3.5 w-40 rounded-sm" />
                            <Skeleton className="h-3 w-14 rounded-sm" />
                        </div>
                        <Skeleton className="h-3 w-72 max-w-full rounded-sm" />
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                        <Skeleton className="size-7 rounded-md" />
                        <Skeleton className="size-7 rounded-md" />
                    </div>
                </div>
            ))}
        </div>
    );
}

/** Exact skeleton matching System maintenance rows, jobs list, and activity history. */
export function SystemSettingsSkeleton() {
    return (
        <div role="status" aria-label="Loading workspace diagnostics" className="space-y-6">
            <div className="settings-group divide-y divide-border/70">
                {Array.from({ length: 3 }).map((_, i) => (
                    <div key={i} className="settings-row">
                        <div className="space-y-1.5">
                            <Skeleton className="h-3.5 w-36 rounded-sm" />
                            <Skeleton className="h-3 w-72 max-w-full rounded-sm" />
                        </div>
                        <Skeleton className="h-8 w-28 rounded-md" />
                    </div>
                ))}
            </div>
            <div className="settings-group divide-y divide-border/70">
                {Array.from({ length: 3 }).map((_, i) => (
                    <div key={i} className="settings-row">
                        <div className="space-y-1.5">
                            <Skeleton className="h-3.5 w-48 rounded-sm" />
                            <Skeleton className="h-3 w-36 rounded-sm" />
                        </div>
                        <Skeleton className="h-3 w-16 rounded-sm" />
                    </div>
                ))}
            </div>
        </div>
    );
}

/** Exact macOS/Linear-style grouped row skeleton for the Offline AI tab. */
export function AiSettingsSkeleton() {
    return (
        <div role="status" aria-label="Loading offline AI settings" className="space-y-6">
            <div className="settings-group">
                <div className="settings-row">
                    <div className="space-y-1.5">
                        <Skeleton className="h-3.5 w-36 rounded-sm" />
                        <Skeleton className="h-3 w-64 rounded-sm" />
                    </div>
                    <Skeleton className="h-8 w-20 rounded-md" />
                </div>
            </div>
            <div className="settings-group divide-y divide-border/70">
                {Array.from({ length: 2 }).map((_, i) => (
                    <div key={i} className="settings-row">
                        <div className="space-y-1.5">
                            <Skeleton className="h-3.5 w-28 rounded-sm" />
                            <Skeleton className="h-3 w-52 rounded-sm" />
                        </div>
                        <div className="flex gap-2">
                            <Skeleton className="h-8 w-52 rounded-md" />
                            <Skeleton className="h-8 w-16 rounded-md" />
                        </div>
                    </div>
                ))}
            </div>
            <div className="settings-group">
                <div className="grid grid-cols-2 divide-x divide-border/70 sm:grid-cols-4">
                    {Array.from({ length: 4 }).map((_, i) => (
                        <div key={i} className="space-y-1.5 px-4 py-3">
                            <Skeleton className="h-3 w-14 rounded-sm" />
                            <Skeleton className="h-5 w-10 rounded-sm" />
                        </div>
                    ))}
                </div>
            </div>
        </div>
    );
}

/** Exact compact row skeleton for Dashboard task and project sections. */
export function DashboardRowsSkeleton({ count = 4 }: { count?: number }) {
    return (
        <div role="status" aria-label="Loading items" className="divide-y divide-border/65">
            {Array.from({ length: count }).map((_, i) => (
                <div key={i} className="flex items-center gap-3 px-4 py-2.5">
                    <Skeleton className="size-4 shrink-0 rounded-full" />
                    <div className="min-w-0 flex-1 space-y-1.5">
                        <Skeleton className="h-3.5 w-3/5 rounded-sm" />
                        <Skeleton className="h-3 w-2/5 rounded-sm" />
                    </div>
                    <Skeleton className="h-3 w-12 shrink-0 rounded-sm" />
                </div>
            ))}
        </div>
    );
}
