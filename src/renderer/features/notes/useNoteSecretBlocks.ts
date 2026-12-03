import { useCallback, useMemo, useRef, useState } from 'react';
import type { Editor, Range } from '@tiptap/core';
import type { SecretBlockSummary, VaultStatus } from '@shared/contracts';
import { exportUnlockedMarkdownFromEditor } from './note-markdown-io';
import type { SecretModalState } from './SecretBlockDialog';
import type { SecretBlockVaultContextValue } from './secret-block-context';
import { syncSecretBlockNodeAttrs } from './secret-block-extension';

interface UseNoteSecretBlocksOptions {
    editor: Editor | null;
    selectedId: string | null;
    title: string;
    vaultStatus: VaultStatus;
    confirm: (options: {
        title: string;
        description: string;
        confirmLabel?: string;
        destructive?: boolean;
    }) => Promise<boolean>;
    onDirty: () => void;
    onError: (message: string) => void;
    onOpenSettingsVault: () => void;
}

export function useNoteSecretBlocks({
    editor,
    selectedId,
    title,
    vaultStatus,
    confirm,
    onDirty,
    onError,
    onOpenSettingsVault,
}: UseNoteSecretBlocksOptions) {
    const [modal, setModal] = useState<SecretModalState>(null);
    const selectedIdRef = useRef(selectedId);
    selectedIdRef.current = selectedId;
    const vaultUnlockedRef = useRef(vaultStatus.unlocked);
    vaultUnlockedRef.current = vaultStatus.unlocked;

    const openCreate = useCallback((range?: Range) => {
        const noteId = selectedIdRef.current;
        if (!noteId) return;
        setModal(
            vaultUnlockedRef.current
                ? { mode: 'create', noteId, range }
                : { mode: 'unlock', resumeCreateRange: range },
        );
    }, []);

    const handleUnlocked = useCallback((resumeCreateRange?: Range) => {
        const noteId = selectedIdRef.current;
        if (resumeCreateRange && noteId) {
            setModal({ mode: 'create', noteId, range: resumeCreateRange });
            return;
        }
        setModal(null);
    }, []);

    const handleCreated = useCallback(
        (summary: SecretBlockSummary, range?: Range) => {
            setModal(null);
            if (!editor || editor.isDestroyed) return;
            const chain = editor.chain().focus();
            if (range) {
                const size = editor.state.doc.content.size;
                const from = Math.max(0, Math.min(range.from, size));
                const to = Math.max(from, Math.min(range.to, size));
                chain.deleteRange({ from, to });
            }
            chain
                .insertSecretBlock({
                    secretId: summary.id,
                    label: summary.label,
                    kind: summary.kind,
                })
                .run();
            onDirty();
        },
        [editor, onDirty],
    );

    const handleUpdated = useCallback(
        (summary: SecretBlockSummary) => {
            setModal(null);
            syncSecretBlockNodeAttrs(editor, summary);
            onDirty();
        },
        [editor, onDirty],
    );

    const exportUnlockedMarkdown = useCallback(() => {
        void exportUnlockedMarkdownFromEditor(
            editor,
            selectedIdRef.current,
            title,
            () =>
                confirm({
                    title: 'Export Markdown with decrypted secrets?',
                    description:
                        'This writes plaintext Vault secret blocks into the exported .md file. Store or delete the file securely.',
                    confirmLabel: 'Export unlocked Markdown',
                    destructive: true,
                }),
            onError,
        );
    }, [confirm, editor, onError, title]);

    const vaultContext: SecretBlockVaultContextValue = useMemo(
        () => ({
            noteId: selectedId ?? '',
            vaultStatus,
            onOpenUnlockModal: () => setModal({ mode: 'unlock' }),
            onEditSecret: (summary) => setModal({ mode: 'edit', block: summary }),
            onSecretMutated: onDirty,
        }),
        [selectedId, vaultStatus, onDirty],
    );

    return {
        openCreate,
        exportUnlockedMarkdown,
        vaultContext,
        dialogProps: {
            modal,
            vaultStatus,
            noteId: selectedId ?? '',
            onClose: () => setModal(null),
            onOpenSettingsVault,
            onUnlocked: handleUnlocked,
            onCreated: handleCreated,
            onUpdated: handleUpdated,
        },
    };
}
