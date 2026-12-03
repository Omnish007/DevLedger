import { ArrowUpRight, ListPlus } from 'lucide-react';
import { NodeViewContent, NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { cn } from '@/lib/utils';

export interface TaskItemChecklistConversionRequest {
    pos: number | undefined;
    blockId: string;
    title: string;
    applyLinkedTask: (taskId: string, blockId: string) => void;
}

export interface DevLedgerTaskItemOptions {
    onOpenLinkedTask?: ((taskId: string) => void) | undefined;
    onConvertChecklistItem?: ((req: TaskItemChecklistConversionRequest) => void) | undefined;
}

/**
 * Editable TipTap TaskItem NodeView adding non-destructive checklist-to-task conversion.
 */
export function TaskItemNodeView({ node, editor, getPos, updateAttributes }: ReactNodeViewProps) {
    const checked = Boolean(node.attrs['checked']);
    const blockId = node.attrs['blockId'] ? String(node.attrs['blockId']) : null;
    const linkedTaskId = node.attrs['linkedTaskId'] ? String(node.attrs['linkedTaskId']) : null;
    const itemText = node.textContent.trim();
    const options = ((editor.storage as unknown as Record<string, DevLedgerTaskItemOptions>)['taskItem'] ??
        {}) as DevLedgerTaskItemOptions;

    function triggerConvert() {
        if (!itemText || !options.onConvertChecklistItem) return;
        const stableBlockId = blockId ?? crypto.randomUUID();
        if (!blockId) {
            updateAttributes({ blockId: stableBlockId });
        }
        options.onConvertChecklistItem({
            pos: typeof getPos === 'function' ? getPos() : undefined,
            blockId: stableBlockId,
            title: itemText.slice(0, 200),
            applyLinkedTask: (taskId, persistedBlockId) => {
                const pos = typeof getPos === 'function' ? getPos() : undefined;
                if (typeof pos === 'number' && !editor.isDestroyed) {
                    const targetNode = editor.state.doc.nodeAt(pos);
                    if (targetNode?.type.name === 'taskItem') {
                        const tr = editor.state.tr.setNodeMarkup(pos, undefined, {
                            ...targetNode.attrs,
                            blockId: persistedBlockId,
                            linkedTaskId: taskId,
                        });
                        editor.view.dispatch(tr);
                        return;
                    }
                }
                updateAttributes({ blockId: persistedBlockId, linkedTaskId: taskId });
            },
        });
    }

    return (
        <NodeViewWrapper as="div" className="note-task-item-row group flex w-full items-start gap-2.5">
            <label
                contentEditable={false}
                onMouseDown={(event) => event.preventDefault()}
                className="inline-flex h-[1.75em] shrink-0 cursor-pointer items-center select-none"
            >
                <input
                    type="checkbox"
                    checked={checked}
                    aria-label="Toggle checklist item"
                    onChange={(event) => updateAttributes({ checked: event.target.checked })}
                />
            </label>
            <NodeViewContent className="note-task-item-content min-w-0 flex-1" />
            <span
                contentEditable={false}
                className="ml-auto inline-flex h-[1.75em] shrink-0 items-center self-start select-none"
            >
                {linkedTaskId ? (
                    <button
                        type="button"
                        onClick={() => options.onOpenLinkedTask?.(linkedTaskId)}
                        title="Open linked task"
                        aria-label="Open linked task"
                        className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-success/30 bg-success-subtle px-2 py-0.5 text-[11px] font-medium text-success-foreground transition-colors hover:bg-success-subtle/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                        <span>Task</span>
                        <ArrowUpRight className="size-2.5" />
                    </button>
                ) : (
                    itemText.length > 0 &&
                    Boolean(options.onConvertChecklistItem) && (
                        <button
                            type="button"
                            onClick={triggerConvert}
                            title="Convert checklist item to task"
                            aria-label="Convert checklist item to task"
                            className={cn(
                                'inline-flex items-center gap-1 rounded-full border border-border/80 bg-surface-subtle/80 px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground opacity-0 transition-opacity hover:border-primary/40 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100',
                            )}
                        >
                            <ListPlus className="size-2.5" />
                            <span>Task</span>
                        </button>
                    )
                )}
            </span>
        </NodeViewWrapper>
    );
}
