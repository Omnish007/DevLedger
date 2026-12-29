import type { ComponentProps } from 'react';
import type { ContactRecord, NoteRecord, WorkspaceNavigationTarget } from '@shared/contracts';
import { NoteContactDialog, NoteInspectorDrawer } from './NoteInspectorDrawer';
import { NoteToTaskDialog, type NoteToTaskDraft } from './NoteToTaskDialog';
import { NoteVersionHistoryDrawer } from './NoteVersionHistoryDrawer';
import { SecretBlockDialog } from './SecretBlockDialog';

interface NoteEditorOverlaysProps {
    inspectorOpen: boolean;
    versionsOpen: boolean;
    selectedId: string | null;
    title: string;
    locked: boolean;
    projectId: string;
    contactPreview: ContactRecord | null;
    noteToTaskDraft: NoteToTaskDraft | null;
    secretDialogProps: Omit<ComponentProps<typeof SecretBlockDialog>, 'onUnlockVault'>;
    onInspectorOpenChange: (open: boolean) => void;
    onVersionsOpenChange: (open: boolean) => void;
    onVersionRestored: (note: NoteRecord) => void;
    onNavigateTarget: (target: WorkspaceNavigationTarget) => void;
    onCreateTaskFromNote: () => void;
    onCloseContact: () => void;
    onCloseTaskDraft: () => void;
    onUnlockVault: (secret: string, recovery?: boolean) => Promise<void>;
}

/** Cohesive overlay bundle for the Notes editor (inspector, versions, contacts, tasks, secrets). */
export function NoteEditorOverlays(props: NoteEditorOverlaysProps) {
    return (
        <>
            <NoteInspectorDrawer
                open={props.inspectorOpen}
                noteId={props.selectedId}
                noteTitle={props.title}
                locked={props.locked}
                canCreateTask={Boolean(props.projectId)}
                onOpenChange={props.onInspectorOpenChange}
                onNavigate={props.onNavigateTarget}
                onCreateTaskFromNote={props.onCreateTaskFromNote}
            />
            <NoteVersionHistoryDrawer
                open={props.versionsOpen}
                noteId={props.selectedId}
                noteTitle={props.title}
                onOpenChange={props.onVersionsOpenChange}
                onRestored={props.onVersionRestored}
            />
            <NoteContactDialog
                contact={props.contactPreview}
                onClose={props.onCloseContact}
                onNavigate={props.onNavigateTarget}
            />
            <NoteToTaskDialog
                draft={props.noteToTaskDraft}
                onClose={props.onCloseTaskDraft}
                onOpenTask={(taskId, taskProjectId) =>
                    props.onNavigateTarget({
                        view: 'tasks',
                        recordId: taskId,
                        projectId: taskProjectId,
                    })
                }
            />
            <SecretBlockDialog {...props.secretDialogProps} onUnlockVault={props.onUnlockVault} />
        </>
    );
}
