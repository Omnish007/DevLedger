import { app, shell } from 'electron';
import { z } from 'zod';
import type { PageRequest } from '../../shared/contracts.ts';
import type { IpcHandlerContext, IpcRegistrar } from './contracts.ts';
import { showOpenDialogForEvent } from './dialogs.ts';
import { idInput, pageRequest } from './schemas.ts';

export function registerDocumentHandlers(register: IpcRegistrar, context: IpcHandlerContext): void {
    const { documents, dependencies } = context;
    register('documents:listPage', pageRequest, (input) => documents.listPage((input ?? {}) as PageRequest));
    register(
        'documents:import',
        z.tuple([z.string().uuid().nullable(), z.boolean()]),
        async ([projectId, protectWithVault], event) => {
            const selection = await showOpenDialogForEvent(event, {
                title: 'Import project document',
                properties: ['openFile'],
                filters: [
                    { name: 'Supported documents', extensions: ['pdf', 'docx', 'xlsx', 'csv', 'txt', 'md'] },
                ],
            });
            if (selection.canceled || selection.filePaths.length === 0) return null;
            const imported = await documents.importFromPath(
                selection.filePaths[0]!,
                projectId ?? null,
                protectWithVault,
            );
            dependencies.onWorkspaceMutated?.(['document']);
            return imported;
        },
    );
    register('documents:open', idInput, async (id) => {
        const opened = await documents.resolveDocumentForOpen(id, app.getPath('temp'));
        const openError = await shell.openPath(opened.path);
        if (openError) {
            if (opened.temporary) await documents.removeTemporaryFile(opened.path);
            throw new Error(`The document could not be opened: ${openError}`);
        }
    });
    register('documents:remove', idInput, (id) => {
        documents.softDeleteDocument(id);
        dependencies.onWorkspaceMutated?.(['document', 'trash']);
    });
}
