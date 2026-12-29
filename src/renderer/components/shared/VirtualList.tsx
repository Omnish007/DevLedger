import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

interface Props<T> {
    items: T[];
    itemHeight: number;
    renderItem: (item: T, index: number) => ReactNode;
    itemKey: (item: T) => string;
    className?: string;
    overscan?: number;
    empty?: ReactNode;
    label: string;
}

/** Fixed-height list virtualization. Only visible rows plus a small overscan are mounted. */
export function VirtualList<T>({
    items,
    itemHeight,
    renderItem,
    itemKey,
    className = '',
    overscan = 6,
    empty,
    label,
}: Props<T>) {
    const viewportRef = useRef<HTMLDivElement | null>(null);
    const scrollRafRef = useRef<number | null>(null);
    const [viewportHeight, setViewportHeight] = useState(480);
    const computeRange = (scrollTop: number, height: number, count: number) => {
        const firstVisible = Math.floor(scrollTop / itemHeight);
        const start = Math.max(0, firstVisible - overscan);
        const visibleCount = Math.ceil(height / itemHeight);
        const end = Math.min(count, firstVisible + visibleCount + overscan);
        return { start, end };
    };
    const [range, setRange] = useState(() => computeRange(0, 480, items.length));
    const latestBoundsRef = useRef({ viewportHeight, count: items.length });
    latestBoundsRef.current = { viewportHeight, count: items.length };

    useEffect(() => {
        const viewport = viewportRef.current;
        if (!viewport) return;
        const measure = () => {
            const nextHeight = Math.max(itemHeight, viewport.clientHeight);
            setViewportHeight(nextHeight);
            const next = computeRange(viewport.scrollTop, nextHeight, latestBoundsRef.current.count);
            setRange((prev) =>
                prev.start === next.start && prev.end === next.end ? prev : next,
            );
        };
        measure();
        if (typeof ResizeObserver === 'undefined') {
            window.addEventListener('resize', measure);
            return () => window.removeEventListener('resize', measure);
        }
        const observer = new ResizeObserver(measure);
        observer.observe(viewport);
        return () => observer.disconnect();
    }, [itemHeight, overscan]);

    useEffect(
        () => () => {
            if (scrollRafRef.current !== null) window.cancelAnimationFrame(scrollRafRef.current);
        },
        [],
    );

    // Preserve scroll position when a row is updated, but return to the top when the
    // identity/order of the result set changes (filter, page, or project switch).
    const itemIdentity = useMemo(() => items.map(itemKey).join('\u001f'), [items, itemKey]);
    useEffect(() => {
        const viewport = viewportRef.current;
        if (!viewport) return;
        viewport.scrollTop = 0;
        const next = computeRange(0, latestBoundsRef.current.viewportHeight, latestBoundsRef.current.count);
        setRange((prev) => (prev.start === next.start && prev.end === next.end ? prev : next));
    }, [itemIdentity]);

    useEffect(() => {
        const viewport = viewportRef.current;
        const next = computeRange(viewport?.scrollTop ?? 0, viewportHeight, items.length);
        setRange((prev) => (prev.start === next.start && prev.end === next.end ? prev : next));
    }, [items.length, itemHeight, overscan, viewportHeight]);

    const handleScroll = () => {
        if (scrollRafRef.current !== null) return;
        scrollRafRef.current = window.requestAnimationFrame(() => {
            scrollRafRef.current = null;
            const viewport = viewportRef.current;
            if (!viewport) return;
            const next = computeRange(
                viewport.scrollTop,
                latestBoundsRef.current.viewportHeight,
                latestBoundsRef.current.count,
            );
            setRange((prev) => (prev.start === next.start && prev.end === next.end ? prev : next));
        });
    };

    if (items.length === 0) return <>{empty}</>;
    const visibleItems = items.slice(range.start, range.end);

    return (
        <div
            ref={viewportRef}
            role="list"
            aria-label={label}
            className={`min-h-0 overflow-auto overscroll-contain ${className}`}
            onScroll={handleScroll}
            style={{ overflowAnchor: 'none', contain: 'layout paint style' }}
        >
            <div style={{ height: items.length * itemHeight, position: 'relative' }}>
                <div style={{ position: 'absolute', insetInline: 0, top: range.start * itemHeight }}>
                    {visibleItems.map((item, index) => (
                        <div
                            key={itemKey(item)}
                            role="listitem"
                            style={{ height: itemHeight, overflow: 'hidden' }}
                        >
                            {renderItem(item, range.start + index)}
                        </div>
                    ))}
                </div>
            </div>
        </div>
    );
}
