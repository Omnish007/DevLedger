import { useCallback, useMemo, useRef, useState } from 'react';

/**
 * Reusable multi-select state supporting individual toggling, shift-range selection, and select-all.
 */
export function useMultiSelect() {
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const lastAnchorRef = useRef<string | null>(null);

    const toggleOne = useCallback(
        (id: string, shiftKey = false, orderedVisibleIds: readonly string[] = []) => {
            setSelectedIds((current) => {
                const next = new Set(current);
                if (
                    shiftKey &&
                    lastAnchorRef.current &&
                    orderedVisibleIds.length > 0 &&
                    orderedVisibleIds.includes(lastAnchorRef.current) &&
                    orderedVisibleIds.includes(id)
                ) {
                    const start = orderedVisibleIds.indexOf(lastAnchorRef.current);
                    const end = orderedVisibleIds.indexOf(id);
                    const [lo, hi] = start <= end ? [start, end] : [end, start];
                    const selectRange = !next.has(id);
                    for (let idx = lo; idx <= hi; idx += 1) {
                        const target = orderedVisibleIds[idx]!;
                        if (selectRange) next.add(target);
                        else next.delete(target);
                    }
                } else {
                    if (next.has(id)) next.delete(id);
                    else next.add(id);
                }
                lastAnchorRef.current = id;
                return Array.from(next);
            });
        },
        [],
    );

    const selectAll = useCallback((visibleIds: readonly string[]) => {
        setSelectedIds((current) => {
            const merged = new Set(current);
            for (const id of visibleIds) merged.add(id);
            return Array.from(merged);
        });
    }, []);

    const clear = useCallback(() => {
        lastAnchorRef.current = null;
        setSelectedIds([]);
    }, []);

    const setSelection = useCallback((ids: readonly string[]) => {
        setSelectedIds(Array.from(new Set(ids)));
    }, []);

    const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
    return useMemo(
        () => ({
            selectedIds,
            selectedSet,
            count: selectedIds.length,
            toggleOne,
            selectAll,
            clear,
            setSelection,
        }),
        [selectedIds, selectedSet, toggleOne, selectAll, clear, setSelection],
    );
}
