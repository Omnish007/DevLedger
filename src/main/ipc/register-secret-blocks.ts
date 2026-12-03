import { z } from 'zod';
import type { SecretBlockKind } from '../../shared/contracts.js';
import type { IpcHandlerContext, IpcRegistrar } from './contracts.ts';
import { idInput } from './schemas.ts';

const secretKindInput = z.enum(['env', 'ssh', 'token', 'credentials', 'database', 'deployment', 'generic']);

const createSecretInput = z.object({
    noteId: idInput,
    label: z.string().trim().min(1).max(120),
    kind: secretKindInput,
    plaintext: z.string().min(1).max(65_536),
});

const updateSecretInput = z.object({
    label: z.string().trim().min(1).max(120).optional(),
    kind: secretKindInput.optional(),
    plaintext: z.string().min(1).max(65_536).optional(),
});

const renderSecretMarkdownInput = z.tuple([idInput, z.string().max(1_000_000)]);

export function registerSecretBlockHandlers(register: IpcRegistrar, context: IpcHandlerContext): void {
    const { secretBlocks, dependencies } = context;

    register('notes:secrets:list', idInput, (noteId) => secretBlocks.listForNote(noteId));
    register('notes:secrets:create', createSecretInput, (input) => {
        const created = secretBlocks.create({
            noteId: input.noteId,
            label: input.label,
            kind: input.kind as SecretBlockKind,
            plaintext: input.plaintext,
        });
        dependencies.onWorkspaceMutated?.(['note']);
        return created;
    });
    register('notes:secrets:reveal', idInput, (blockId) => secretBlocks.reveal(blockId));
    register('notes:secrets:update', z.tuple([idInput, updateSecretInput]), ([blockId, input]) => {
        const updated = secretBlocks.update(blockId, {
            label: input.label,
            kind: input.kind as SecretBlockKind | undefined,
            plaintext: input.plaintext,
        });
        dependencies.onWorkspaceMutated?.(['note']);
        return updated;
    });
    register('notes:secrets:copy', idInput, (blockId) => secretBlocks.copyToClipboard(blockId));
    register('notes:secrets:remove', idInput, (blockId) => {
        secretBlocks.softDelete(blockId);
        dependencies.onWorkspaceMutated?.(['note']);
    });
    register('notes:secrets:renderMarkdown', renderSecretMarkdownInput, ([noteId, markdown]) =>
        secretBlocks.renderMarkdownWithUnlockedSecrets(noteId, markdown),
    );
}
