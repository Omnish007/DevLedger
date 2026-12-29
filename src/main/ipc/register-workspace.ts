import { BrowserWindow, nativeTheme } from 'electron';
import { z } from 'zod';
import type {
    AppMetadata,
    BulkDocumentAction,
    BulkNoteAction,
    BulkTaskAction,
    ContactInput,
    EntityType,
    NoteInput,
    NoteTemplateInput,
    PageRequest,
    ProjectInput,
    ProjectStatus,
    TaskFromNoteInput,
    TaskInput,
    TaskStatus,
} from '../../shared/contracts.ts';
import {
    emptyWorkspaceTrash,
    listTrashPage,
    purgeFromTrash,
    restoreFromTrash,
} from '../services/workspace/trash.ts';
import type { IpcHandlerContext, IpcRegistrar } from './contracts.ts';
import { showOpenDialogForEvent, showSaveDialogForEvent } from './dialogs.ts';
import {
    bulkDocumentAction,
    bulkNoteAction,
    bulkTaskAction,
    captureTaskInput,
    contactInput,
    entityType,
    idInput,
    noInput,
    noteInput,
    noteTemplateInput,
    noteTemplateUpdate,
    noteUpdate,
    pageRequest,
    projectInput,
    projectUpdate,
    taskFromNoteInput,
    taskInput,
    taskUpdate,
    trashPageRequest,
} from './schemas.ts';
import { isQuickCaptureShortcut } from '../../domain/keyboard-shortcuts.ts';

export function registerWorkspaceHandlers(register: IpcRegistrar, context: IpcHandlerContext): void {
    const { dependencies, workspace, vault, vaultDeviceKeyStore, documents, jobs, notifications } = context;
    register('app:metadata', noInput, (): AppMetadata => ({
        appName: 'DevLedger',
        version: dependencies.version,
        dataDirectory: dependencies.dataDirectory,
        platform: process.platform,
    }));
    register('dashboard:summary', noInput, () => workspace.dashboardSummary());
    register(
        'notifications:list',
        z.tuple([
            z.enum(['all', 'unread', 'read', 'dismissed']).optional(),
            z.number().int().min(1).max(100).optional(),
            z.object({ createdAt: z.string().datetime(), id: idInput }).optional(),
        ]),
        ([filter, limit, before]) => notifications.list(filter ?? 'all', limit ?? 100, before),
    );
    register('notifications:unreadCount', noInput, () => notifications.unreadCount());
    register('notifications:markRead', idInput, (id) => notifications.markRead(id));
    register(
        'notifications:snooze',
        z.tuple([idInput, z.union([z.literal(15), z.literal(60), z.literal(240), z.literal(1440)])]),
        ([id, minutes]) => {
            notifications.snooze(id, minutes);
            dependencies.onRemindersChanged?.();
        },
    );
    register('notifications:dismiss', idInput, (id) => notifications.dismiss(id));
    register('notifications:markAllRead', noInput, () => notifications.markAllRead());
    register('notifications:deliverDue', noInput, async () => {
        if (dependencies.onDeliverDueReminders) {
            const delivered = await dependencies.onDeliverDueReminders();
            return { notifications: delivered, nativeShown: Boolean(delivered.length) };
        }
        const result = notifications.processDueReminders();
        const nativeShown = result.notifications.length
            ? Boolean(dependencies.onDispatchNotifications?.(result.notifications))
            : false;
        return { notifications: result.notifications, nativeShown };
    });
    register('notifications:sendTest', noInput, () => {
        const item = notifications.createSystemNotification(
            'system',
            'Reminder alert test · DevLedger',
            'In-app and desktop/web reminder notifications are active.',
            `test:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
        );
        dependencies.onDispatchNotifications?.([item]);
        return item;
    });

    register('projects:listPage', pageRequest, (input) =>
        workspace.listProjectsPage((input ?? {}) as PageRequest),
    );
    register('projects:get', idInput, (id) => workspace.getProjectById(id));
    register('projects:getNames', z.array(idInput).max(200), (ids) => workspace.getProjectNames(ids));
    register('contacts:listPage', pageRequest, (input) =>
        workspace.listContactsPage((input ?? {}) as PageRequest),
    );
    register('contacts:get', idInput, (id) => workspace.getContactById(id));
    register('contacts:create', contactInput, (input) => workspace.createContact(input as ContactInput));
    register('contacts:update', z.tuple([idInput, contactInput.partial()]), ([id, input]) =>
        workspace.updateContact(id, input as Partial<ContactInput>),
    );
    register('contacts:remove', idInput, (id) => workspace.removeContact(id));
    register('projects:create', projectInput, (input) => workspace.createProject(input as ProjectInput));
    register('projects:update', z.tuple([idInput, projectUpdate]), ([id, input]) =>
        workspace.updateProject(id, input as Partial<ProjectInput> & { status?: ProjectStatus | undefined }),
    );
    register('projects:archive', idInput, (id) => workspace.archiveProject(id));
    register('projects:restore', idInput, (id) => workspace.restoreProject(id));
    register(
        'projects:remove',
        z.tuple([idInput, z.enum(['detach', 'cascade']).optional()]),
        ([id, mode]) => {
            const result = workspace.removeProject(id, mode ?? 'detach');
            dependencies.onWorkspaceMutated?.([
                'project',
                'task',
                'note',
                'document',
                'trash',
            ]);
            return result;
        },
    );
    register('projects:export', idInput, async (id, event) => {
        const project = dependencies.db
            .prepare('SELECT name FROM projects WHERE id = ? AND deleted_at IS NULL')
            .get(id) as { name: string } | undefined;
        if (!project) throw new Error('Project not found.');
        const safeName =
            project.name
                .replace(/[^a-zA-Z0-9._-]+/g, '-')
                .replace(/^-+|-+$/g, '')
                .slice(0, 80) || 'project';
        const selection = await showSaveDialogForEvent(event, {
            title: 'Export project archive',
            defaultPath: `${safeName}-${new Date().toISOString().slice(0, 10)}.zip`,
            filters: [{ name: 'DevLedger project export', extensions: ['zip'] }],
        });
        if (selection.canceled || !selection.filePath) return null;
        return jobs.enqueueAndWait<string>(
            'project.export',
            'project',
            id,
            { projectId: id, targetPath: selection.filePath },
            { priority: 6 },
        );
    });
    register('projects:import', noInput, async (_input, event) => {
        const selection = await showOpenDialogForEvent(event, {
            title: 'Import DevLedger project archive',
            properties: ['openFile'],
            filters: [{ name: 'DevLedger project export', extensions: ['zip'] }],
        });
        if (selection.canceled || selection.filePaths.length === 0) return null;
        return jobs.enqueueAndWait(
            'project.import',
            'workspace',
            'local',
            { archivePath: selection.filePaths[0]! },
            { priority: 6 },
        );
    });

    register('notes:listPage', pageRequest, (input) => workspace.listNotesPage((input ?? {}) as PageRequest));
    register('notes:get', idInput, (id) => workspace.getNoteById(id));
    register('notes:lock', idInput, (id) => vault.lockNote(id));
    register('notes:unlock', idInput, (id) => vault.unlockNote(id));
    register('notes:unprotect', idInput, (id) => vault.unprotectNote(id));
    register(
        'notes:saveLocked',
        z.tuple([
            idInput,
            z.object({
                title: z.string().max(240),
                content: z.string().max(2_000_000),
                projectId: z.string().uuid().nullable(),
            }),
        ]),
        ([id, input]) => vault.saveLockedNote(id, input),
    );
    register('notes:create', noteInput, (input) => {
        const note = workspace.createNote(input as NoteInput);
        dependencies.onWorkspaceMutated?.(['note']);
        return note;
    });
    register('notes:update', z.tuple([idInput, noteUpdate]), ([id, input]) => {
        const note = workspace.updateNote(id, input as Partial<NoteInput>);
        dependencies.onWorkspaceMutated?.(['note']);
        return note;
    });
    register('notes:remove', idInput, (id) => {
        workspace.removeNote(id);
        dependencies.onWorkspaceMutated?.(['note', 'trash']);
    });

    register('templates:list', noInput, () => workspace.listNoteTemplates());
    register('templates:create', noteTemplateInput, (input) => {
        const created = workspace.createNoteTemplate(input as NoteTemplateInput);
        dependencies.onWorkspaceMutated?.(['settings']);
        return created;
    });
    register('templates:update', z.tuple([idInput, noteTemplateUpdate]), ([id, input]) => {
        const updated = workspace.updateNoteTemplate(id, input as Partial<NoteTemplateInput>);
        dependencies.onWorkspaceMutated?.(['settings']);
        return updated;
    });
    register('templates:remove', idInput, (id) => {
        workspace.deleteNoteTemplate(id);
        dependencies.onWorkspaceMutated?.(['settings']);
    });

    const closeIfCaptureWindow = (event: Electron.IpcMainInvokeEvent) => {
        const senderWindow = BrowserWindow.fromWebContents(event.sender);
        const isCaptureWindow =
            Boolean(senderWindow?.getTitle().startsWith('Quick capture')) ||
            event.sender.getURL().includes('capture=1');
        if (isCaptureWindow && senderWindow && !senderWindow.isDestroyed()) {
            setImmediate(() => {
                if (!senderWindow.isDestroyed()) senderWindow.close();
            });
        }
    };

    register('capture:save', noteInput, (input, event) => {
        const note = workspace.createNote(input as NoteInput);
        closeIfCaptureWindow(event);
        dependencies.onWorkspaceMutated?.(['note']);
        return note;
    });
    register('capture:saveTask', captureTaskInput, (input, event) => {
        const { startTimer, ...taskFields } = input;
        const task = workspace.createTask(taskFields as TaskInput);
        if (startTimer) {
            workspace.startTimer(task.id);
        }
        closeIfCaptureWindow(event);
        dependencies.onWorkspaceMutated?.(startTimer ? ['task', 'timer'] : ['task']);
        return task;
    });
    register('capture:open', noInput, () => dependencies.openQuickCapture?.());

    register('tasks:listPage', pageRequest, (input) => workspace.listTasksPage((input ?? {}) as PageRequest));
    register('tasks:get', idInput, (id) => workspace.getTaskById(id));
    register('tasks:getTitles', z.array(idInput).max(200), (ids) => workspace.getTaskTitles(ids));
    register('tasks:relationSummaries', z.array(idInput).max(200), (ids) =>
        workspace.getTaskRelationSummaries(ids),
    );
    register('tasks:create', taskInput, (input) => {
        const task = workspace.createTask(input as TaskInput);
        dependencies.onWorkspaceMutated?.(['task']);
        return task;
    });
    register('tasks:createFromNote', taskFromNoteInput, (input) => {
        const result = workspace.createTaskFromNote(input as TaskFromNoteInput);
        dependencies.onWorkspaceMutated?.(['task', 'note']);
        return result;
    });
    register('tasks:update', z.tuple([idInput, taskUpdate]), ([id, input]) => {
        const task = workspace.updateTask(
            id,
            input as Partial<TaskInput> & { status?: TaskStatus | undefined },
        );
        dependencies.onWorkspaceMutated?.(['task']);
        return task;
    });
    register('tasks:remove', idInput, (id) => {
        workspace.removeTask(id);
        dependencies.onWorkspaceMutated?.(['task', 'trash']);
    });
    register('tasks:startTimer', idInput, (id) => {
        const entryId = workspace.startTimer(id);
        dependencies.onWorkspaceMutated?.(['timer', 'task']);
        return entryId;
    });
    register('tasks:stopTimer', idInput, (id) => {
        const seconds = workspace.stopTimer(id);
        dependencies.onWorkspaceMutated?.(['timer', 'task']);
        return seconds;
    });
    register('tasks:activeTimer', noInput, () => workspace.getActiveTimer());
    register(
        'tasks:resolveTimerRecovery',
        z.tuple([idInput, z.enum(['resume', 'stop', 'discard']), z.string().datetime().optional()]),
        ([taskId, action, endedAt]) => workspace.resolveTimerRecovery(taskId, action, endedAt),
    );

    register('bulk:tasks', z.tuple([z.array(idInput).max(200), bulkTaskAction]), ([ids, action]) => {
        const result = workspace.bulkTasks(ids, action as BulkTaskAction);
        dependencies.onWorkspaceMutated?.(action.type === 'delete' ? ['task', 'trash'] : ['task']);
        return result;
    });
    register('bulk:notes', z.tuple([z.array(idInput).max(200), bulkNoteAction]), ([ids, action]) => {
        const result = workspace.bulkNotes(ids, action as BulkNoteAction);
        dependencies.onWorkspaceMutated?.(action.type === 'delete' ? ['note', 'trash'] : ['note']);
        return result;
    });
    register('bulk:documents', z.tuple([z.array(idInput).max(200), bulkDocumentAction]), ([ids, action]) => {
        const result = documents.bulkDocuments(ids, action as BulkDocumentAction);
        dependencies.onWorkspaceMutated?.(action.type === 'delete' ? ['document', 'trash'] : ['document']);
        return result;
    });

    register('trash:listPage', trashPageRequest, (input) =>
        listTrashPage(
            dependencies.db,
            (input ?? {}) as PageRequest & { entityType?: EntityType | undefined },
        ),
    );
    register(
        'trash:restore',
        z.tuple([entityType, idInput, z.string().uuid().nullable().optional()]),
        ([type, entityId, targetProjectId]) => {
            restoreFromTrash(dependencies.db, type, entityId, targetProjectId);
            dependencies.onWorkspaceMutated?.([type, 'trash']);
        },
    );
    register('trash:purge', z.tuple([entityType, idInput]), async ([type, entityId]) => {
        await purgeFromTrash(dependencies.db, documents, type, entityId);
        dependencies.onWorkspaceMutated?.(['trash']);
    });
    register('trash:empty', noInput, async () => {
        const res = await emptyWorkspaceTrash(dependencies.db, documents);
        dependencies.onWorkspaceMutated?.(['trash']);
        return res;
    });

    register('vault:status', noInput, () => vault.status());
    register('vault:setup', z.string().min(12).max(1024), async (passphrase) => {
        const res = await vault.setup(passphrase);
        dependencies.onWorkspaceMutated?.(['vault']);
        return res;
    });
    register(
        'vault:unlock',
        z.tuple([z.string().min(1).max(1024), z.boolean()]),
        async ([secret, recovery]) => {
            await (recovery ? vault.unlockWithRecoveryKey(secret) : vault.unlockWithPassphrase(secret));
            dependencies.onWorkspaceMutated?.(['vault']);
        },
    );
    register('vault:lock', noInput, async () => {
        vault.lock();
        await documents.cleanupDecryptedTemporaryFiles();
        dependencies.onWorkspaceMutated?.(['vault']);
    });
    register('vault:changePassphrase', z.string().min(12).max(1024), (passphrase) =>
        vault.changePassphrase(passphrase),
    );
    register('vault:configureDeviceUnlock', z.boolean(), async (enabled) => {
        if (enabled) {
            const key = vault.copyEncryptionKey();
            try {
                await vaultDeviceKeyStore.save(key);
            } finally {
                key.fill(0);
            }
        } else await vaultDeviceKeyStore.remove();
        workspace.setSetting('vault.deviceUnlockEnabled', enabled);
    });

    register('settings:list', noInput, () => workspace.getSettings());
    register(
        'settings:set',
        z.tuple([
            z.string().min(1).max(64),
            z.unknown().refine((val) => {
                if (val === undefined) return false;
                try {
                    return typeof JSON.stringify(val) === 'string';
                } catch {
                    return false;
                }
            }, 'Setting value must be JSON-serializable and cannot be undefined.'),
        ]),
        ([key, value]) => {
            if (key === 'theme' && nativeTheme) {
                nativeTheme.themeSource = value === 'light' || value === 'dark' ? value : 'system';
            }
            if (key === 'shortcuts.quickCapture') {
                if (!isQuickCaptureShortcut(value))
                    throw new Error('Choose one of the supported quick-capture shortcuts.');
                if (!dependencies.setQuickCaptureShortcut?.(value))
                    throw new Error(
                        'That global shortcut is already in use by another application. Choose a different shortcut.',
                    );
            }
            workspace.setSetting(key, value);
        },
    );
}
