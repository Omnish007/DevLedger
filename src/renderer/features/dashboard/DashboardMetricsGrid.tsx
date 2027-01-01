import { ArrowUpRight, type LucideIcon } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

export interface DashboardMetricCardItem {
    label: string;
    hint: string;
    value: number | string;
    onClick: () => void;
    tone: 'neutral' | 'warning' | 'danger';
    icon: LucideIcon;
}

export function DashboardMetricsGrid({
    metrics,
    loading = false,
}: {
    metrics: DashboardMetricCardItem[];
    loading?: boolean;
}) {
    return (
        <section
            aria-label="Workspace summary"
            className="settings-group grid grid-cols-2 divide-x divide-y divide-border/70 lg:grid-cols-4 lg:divide-y-0"
        >
            {metrics.map((item) => {
                const valueColor =
                    item.tone === 'danger'
                        ? 'text-danger-foreground'
                        : item.tone === 'warning'
                          ? 'text-warning-foreground'
                          : 'text-foreground';
                const dotColor =
                    item.tone === 'danger' ? 'bg-danger' : item.tone === 'warning' ? 'bg-warning' : null;
                return (
                    <button
                        key={item.label}
                        type="button"
                        onClick={item.onClick}
                        className="group cursor-pointer px-4 py-3 text-left transition-colors hover:bg-surface-hover/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                        <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                                {dotColor && (
                                    <span
                                        aria-hidden="true"
                                        className={cn('size-1.5 rounded-full', dotColor)}
                                    />
                                )}
                                {item.label}
                            </span>
                            <ArrowUpRight
                                className="size-3 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-80 group-focus-visible:opacity-80"
                                aria-hidden="true"
                            />
                        </div>
                        {loading ? (
                            <Skeleton className="mt-1 h-5 w-10 rounded-sm" />
                        ) : (
                            <div
                                className={cn(
                                    'mt-1 text-[20px] font-semibold leading-tight tracking-[-0.02em] tabular-nums',
                                    valueColor,
                                )}
                            >
                                {item.value}
                            </div>
                        )}
                        <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{item.hint}</p>
                    </button>
                );
            })}
        </section>
    );
}
