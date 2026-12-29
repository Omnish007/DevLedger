import { useEffect, useState } from 'react';
import type { NoteFolderRecord, NoteRecord } from '@shared/contracts';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';

interface NoteMoveDialogProps {
    note: NoteRecord | null;
    projectNames: Record<string, string>;
    folders: NoteFolderRecord[];
    onClose: () => void;
    onConfirm: (noteId: string, target: { projectId: string | null; folderId: string | null }) => void;
}

/** Keyboard-accessible alternative to drag-and-drop for moving a note across projects/folders. */
export function NoteMoveDialog({ note, projectNames, folders, onClose, onConfirm }: NoteMoveDialogProps) {
    const [projectId, setProjectId] = useState('');
    const [folderId, setFolderId] = useState('');

    useEffect(() => {
        if (!note) return;
        setProjectId(note.projectId ?? '');
        setFolderId(note.folderId ?? '');
    }, [note]);

    const matchingFolders = folders.filter((f) => (f.projectId ?? '') === projectId);

    return (
        <Dialog open={Boolean(note)} onOpenChange={(open) => !open && onClose()}>
            <DialogContent className="sm:max-w-md">
                <DialogHeader>
                    <DialogTitle>Move note</DialogTitle>
                    <DialogDescription>
                        {note
                            ? `Choose a destination for “${note.title}”. Links, mentions, tags, and versions stay intact.`
                            : ''}
                    </DialogDescription>
                </DialogHeader>
                <div className="space-y-4 py-2">
                    <div className="space-y-1.5">
                        <Label htmlFor="move-note-project">Project</Label>
                        <NativeSelect
                            id="move-note-project"
                            value={projectId}
                            onChange={(e) => {
                                setProjectId(e.target.value);
                                setFolderId('');
                            }}
                        >
                            <NativeSelectOption value="">Inbox (No project)</NativeSelectOption>
                            {Object.entries(projectNames).map(([id, name]) => (
                                <NativeSelectOption key={id} value={id}>
                                    {name}
                                </NativeSelectOption>
                            ))}
                        </NativeSelect>
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="move-note-folder">Folder</Label>
                        <NativeSelect
                            id="move-note-folder"
                            value={folderId}
                            onChange={(e) => setFolderId(e.target.value)}
                        >
                            <NativeSelectOption value="">Root (no folder)</NativeSelectOption>
                            {matchingFolders.map((f) => (
                                <NativeSelectOption key={f.id} value={f.id}>
                                    {f.name}
                                </NativeSelectOption>
                            ))}
                        </NativeSelect>
                    </div>
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button
                        onClick={() => {
                            if (!note) return;
                            onConfirm(note.id, { projectId: projectId || null, folderId: folderId || null });
                            onClose();
                        }}
                    >
                        Move note
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
