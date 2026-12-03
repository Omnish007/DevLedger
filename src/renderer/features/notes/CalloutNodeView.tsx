import { AlertTriangle, Info, Lightbulb, ShieldAlert, X } from 'lucide-react';
import { NodeViewContent, NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { cn } from '@/lib/utils';
import { normalizeCalloutVariant, type CalloutVariant } from './callout-extension';

const VARIANT_META: Record<
    CalloutVariant,
    { label: string; icon: typeof Info; accentClass: string; badgeClass: string }
> = {
    info: {
        label: 'Info',
        icon: Info,
        accentClass: 'border-info/30 bg-info-subtle/60',
        badgeClass: 'text-info-foreground',
    },
    tip: {
        label: 'Tip',
        icon: Lightbulb,
        accentClass: 'border-success/30 bg-success-subtle/60',
        badgeClass: 'text-success-foreground',
    },
    warning: {
        label: 'Warning',
        icon: AlertTriangle,
        accentClass: 'border-warning/35 bg-warning-subtle/70',
        badgeClass: 'text-warning-foreground',
    },
    danger: {
        label: 'Danger',
        icon: ShieldAlert,
        accentClass: 'border-danger/35 bg-danger-subtle/70',
        badgeClass: 'text-danger-foreground',
    },
};

const VARIANT_ORDER: CalloutVariant[] = ['info', 'tip', 'warning', 'danger'];

/**
 * Editable TipTap NodeView for technical callout blocks.
 */
export function CalloutNodeView({ node, selected, editor, getPos, updateAttributes }: ReactNodeViewProps) {
    const variant = normalizeCalloutVariant(node.attrs['variant']);
    const meta = VARIANT_META[variant];
    const Icon = meta.icon;

    function unwrapCallout() {
        const pos = getPos();
        if (typeof pos !== 'number') {
            editor.chain().focus().unsetCallout().run();
            return;
        }
        editor
            .chain()
            .focus()
            .setTextSelection(pos + 2)
            .unsetCallout()
            .run();
    }

    return (
        <NodeViewWrapper
            as="aside"
            data-type="callout"
            data-variant={variant}
            className={cn(
                'note-callout group relative my-3 rounded-xl border px-3.5 py-2.5 transition-shadow',
                meta.accentClass,
                selected && 'ring-2 ring-ring/50',
            )}
        >
            <div
                contentEditable={false}
                className="mb-1.5 flex items-center justify-between gap-2 select-none"
            >
                <div className="flex items-center gap-1.5">
                    <Icon className={cn('size-3.5 shrink-0', meta.badgeClass)} />
                    <span
                        className={cn('text-[11px] font-semibold tracking-wider uppercase', meta.badgeClass)}
                    >
                        {meta.label}
                    </span>
                </div>
                <div className="flex items-center gap-0.5 opacity-80 transition-opacity group-hover:opacity-100">
                    {VARIANT_ORDER.map((candidate) => (
                        <button
                            key={candidate}
                            type="button"
                            onClick={() => updateAttributes({ variant: candidate })}
                            aria-label={`Set callout style to ${VARIANT_META[candidate].label}`}
                            aria-pressed={candidate === variant}
                            className={cn(
                                'rounded px-1.5 py-0.5 text-[10px] font-medium capitalize transition-colors',
                                candidate === variant
                                    ? 'bg-background/85 text-foreground shadow-xs'
                                    : 'text-muted-foreground hover:bg-background/50 hover:text-foreground',
                            )}
                        >
                            {candidate}
                        </button>
                    ))}
                    <button
                        type="button"
                        onClick={unwrapCallout}
                        aria-label="Remove callout formatting"
                        title="Remove callout formatting"
                        className="ml-1 inline-flex size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-background/70 hover:text-foreground"
                    >
                        <X className="size-3" />
                    </button>
                </div>
            </div>
            <NodeViewContent className="note-callout-content min-w-0 text-[13.5px] leading-relaxed [&>*:first-child]:mt-0 [&>*:last-child]:mb-0" />
        </NodeViewWrapper>
    );
}
