import { ArrowUpRight, File, FileText, FolderKanban, KeyRound, ListChecks, User } from 'lucide-react';
import type { EntityType, McpPendingApprovalRecord, WorkspaceNavigationTarget } from '@shared/contracts';
import { targetFromRecord } from '@/lib/navigation';
import { cn } from '@/lib/utils';

interface ApprovalMetaChipsProps {
    item: McpPendingApprovalRecord;
    size?: 'sm' | 'md';
    onNavigateTarget?: ((target: WorkspaceNavigationTarget) => void) | undefined;
}

function getTargetIcon(item: McpPendingApprovalRecord) {
    if (item.toolName === 'secrets_meta:request_reveal') return KeyRound;
    const byType: Record<EntityType, typeof FileText> = {
        note: FileText,
        task: ListChecks,
        project: FolderKanban,
        contact: User,
        document: File,
    };
    return (item.targetEntityType && byType[item.targetEntityType]) || KeyRound;
}

function Chip({
    icon: Icon,
    label,
    size,
    title,
    onClick,
}: {
    icon: typeof FileText;
    label: string;
    size: 'sm' | 'md';
    title?: string | undefined;
    onClick?: (() => void) | undefined;
}) {
    const className = cn(
        'inline-flex max-w-full items-center rounded-md border border-border/75 bg-surface-subtle/75 text-foreground/90',
        size === 'md' ? 'gap-1.5 px-2.5 py-1 text-[11.5px]' : 'gap-1 px-2 py-0.5 text-[11px]',
        onClick &&
            'cursor-pointer transition-colors hover:border-primary/45 hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
    );
    if (onClick) {
        return (
            <button type="button" onClick={onClick} title={title} className={className}>
                <Icon className="size-3 shrink-0 text-muted-foreground" />
                <span className="truncate">{label}</span>
                <ArrowUpRight className="size-3 shrink-0 text-muted-foreground/80" />
            </button>
        );
    }
    return (
        <span className={className} title={title}>
            <Icon className="size-3 shrink-0 text-muted-foreground" />
            <span className="truncate">{label}</span>
        </span>
    );
}

export function ApprovalMetaChips({ item, size = 'md', onNavigateTarget }: ApprovalMetaChipsProps) {
    const showNoteChip = Boolean(item.noteTitle && item.targetLabel !== `note: ${item.noteTitle}`);
    if (!item.targetLabel && !showNoteChip && !item.projectName) return null;

    const TargetIcon = getTargetIcon(item);
    const targetNav =
        onNavigateTarget && item.targetEntityType && item.targetEntityId
            ? () =>
                  onNavigateTarget(
                      targetFromRecord(item.targetEntityType!, item.targetEntityId!, item.projectId),
                  )
            : undefined;
    const noteNav =
        onNavigateTarget && item.noteId
            ? () =>
                  onNavigateTarget({
                      view: 'notes',
                      recordId: item.noteId!,
                      projectId: item.projectId ?? null,
                  })
            : undefined;
    const projectNav =
        onNavigateTarget && item.projectId
            ? () => onNavigateTarget({ view: 'projects', recordId: item.projectId! })
            : undefined;

    return (
        <div className="flex flex-wrap items-center gap-1.5">
            {item.targetLabel && (
                <Chip
                    icon={TargetIcon}
                    label={item.targetLabel}
                    size={size}
                    title={
                        targetNav
                            ? `Open ${item.targetEntityType === 'note' && item.toolName === 'secrets_meta:request_reveal' ? 'note containing this secret block' : item.targetEntityType}`
                            : undefined
                    }
                    onClick={targetNav}
                />
            )}
            {showNoteChip && item.noteTitle && (
                <Chip
                    icon={FileText}
                    label={item.noteTitle}
                    size={size}
                    title={noteNav ? `Open note “${item.noteTitle}”` : undefined}
                    onClick={noteNav}
                />
            )}
            {item.projectName && (
                <Chip
                    icon={FolderKanban}
                    label={item.projectName}
                    size={size}
                    title={projectNav ? `Open project “${item.projectName}”` : undefined}
                    onClick={projectNav}
                />
            )}
        </div>
    );
}
