import type {
    AiSummary,
    BackupCreationResult,
    OllamaStatus,
    SemanticIndexReport,
    SemanticVectorStats,
    VaultStatus,
} from './ai-vault.ts';
import type {
    BulkActionResult,
    EntityType,
    PageRequest,
    PageResult,
    ProjectStatus,
    RecordSummary,
    TaskStatus,
    WorkspaceMutationTopic,
    WorkspaceNavigationTarget,
} from './common.ts';
import type {
    ActivityRecord,
    BackgroundJobRecord,
    EntityLinkRecord,
    NotificationDeliveryPayload,
    NotificationRecord,
    ProjectGraphData,
    ReminderRecord,
    SecretBlockKind,
    SecretBlockRevealResult,
    SecretBlockSummary,
    SecretCopyResult,
    TagRecord,
    TaskBlockerRecord,
    TimeEntryRecord,
    TrashItemRecord,
} from './operations.ts';
import type {
    ActiveTimerRecord,
    AppMetadata,
    BulkDocumentAction,
    BulkNoteAction,
    BulkTaskAction,
    ContactInput,
    ContactRecord,
    DashboardSummary,
    DocumentRecord,
    ImportResult,
    NoteInput,
    NoteRecord,
    NoteTemplateInput,
    NoteTemplateRecord,
    ProjectImportResult,
    ProjectInput,
    ProjectRecord,
    ProtectedNoteRecord,
    SearchInput,
    SearchResult,
    TaskFromNoteInput,
    TaskFromNoteResult,
    TaskInput,
    TaskRecord,
    TaskRelationSummary,
} from './workspace.ts';

export interface DevLedgerApi {
    app: { getMetadata(): Promise<AppMetadata> };
    dashboard: { getSummary(): Promise<DashboardSummary> };
    contacts: {
        listPage(input?: PageRequest): Promise<PageResult<ContactRecord>>;
        get(id: string): Promise<ContactRecord | null>;
        create(input: ContactInput): Promise<ContactRecord>;
        update(id: string, input: Partial<ContactInput>): Promise<ContactRecord>;
        remove(id: string): Promise<void>;
    };
    projects: {
        listPage(input?: PageRequest): Promise<PageResult<ProjectRecord>>;
        get(id: string): Promise<ProjectRecord | null>;
        getNames(ids: string[]): Promise<Record<string, string>>;
        create(input: ProjectInput): Promise<ProjectRecord>;
        update(
            id: string,
            input: Partial<ProjectInput> & { status?: ProjectStatus | undefined },
        ): Promise<ProjectRecord>;
        archive(id: string): Promise<void>;
        restore(id: string): Promise<ProjectRecord>;
        export(id: string): Promise<string | null>;
        import(): Promise<ProjectImportResult | null>;
    };
    notes: {
        listPage(input?: PageRequest): Promise<PageResult<NoteRecord>>;
        get(id: string): Promise<NoteRecord>;
        lock(id: string): Promise<void>;
        unlock(id: string): Promise<ProtectedNoteRecord>;
        unprotect(id: string): Promise<NoteRecord>;
        saveLocked(
            id: string,
            input: { title: string; content: string; projectId: string | null },
        ): Promise<ProtectedNoteRecord>;
        create(input: NoteInput): Promise<NoteRecord>;
        update(id: string, input: Partial<NoteInput>): Promise<NoteRecord>;
        remove(id: string): Promise<void>;
        secrets: {
            list(noteId: string): Promise<SecretBlockSummary[]>;
            create(input: {
                noteId: string;
                label: string;
                kind: SecretBlockKind;
                plaintext: string;
            }): Promise<SecretBlockSummary>;
            reveal(blockId: string): Promise<SecretBlockRevealResult>;
            update(
                blockId: string,
                input: {
                    label?: string | undefined;
                    kind?: SecretBlockKind | undefined;
                    plaintext?: string | undefined;
                },
            ): Promise<SecretBlockSummary>;
            copy(blockId: string): Promise<SecretCopyResult>;
            remove(blockId: string): Promise<void>;
            renderMarkdown(noteId: string, markdown: string): Promise<string>;
        };
    };
    templates: {
        list(): Promise<NoteTemplateRecord[]>;
        create(input: NoteTemplateInput): Promise<NoteTemplateRecord>;
        update(id: string, input: Partial<NoteTemplateInput>): Promise<NoteTemplateRecord>;
        remove(id: string): Promise<void>;
    };
    tasks: {
        listPage(input?: PageRequest): Promise<PageResult<TaskRecord>>;
        get(id: string): Promise<TaskRecord | null>;
        getTitles(ids: string[]): Promise<Record<string, string>>;
        relationSummaries(ids: string[]): Promise<Record<string, TaskRelationSummary>>;
        create(input: TaskInput): Promise<TaskRecord>;
        createFromNote(input: TaskFromNoteInput): Promise<TaskFromNoteResult>;
        update(
            id: string,
            input: Partial<TaskInput> & { status?: TaskStatus | undefined },
        ): Promise<TaskRecord>;
        remove(id: string): Promise<void>;
        startTimer(taskId: string): Promise<string>;
        stopTimer(taskId: string): Promise<number>;
        getActiveTimer(): Promise<ActiveTimerRecord | null>;
        resolveTimerRecovery(
            taskId: string,
            action: 'resume' | 'stop' | 'discard',
            endedAt?: string,
        ): Promise<void>;
    };
    documents: {
        listPage(input?: PageRequest): Promise<PageResult<DocumentRecord>>;
        import(projectId?: string | null, protectWithVault?: boolean): Promise<ImportResult | null>;
        open(id: string): Promise<void>;
        remove(id: string): Promise<void>;
    };
    bulk: {
        tasks(ids: string[], action: BulkTaskAction): Promise<BulkActionResult>;
        notes(ids: string[], action: BulkNoteAction): Promise<BulkActionResult>;
        documents(ids: string[], action: BulkDocumentAction): Promise<BulkActionResult>;
    };
    trash: {
        listPage(
            input?: PageRequest & { entityType?: EntityType | undefined },
        ): Promise<PageResult<TrashItemRecord>>;
        restore(entityType: EntityType, entityId: string, targetProjectId?: string | null): Promise<void>;
        purge(entityType: EntityType, entityId: string): Promise<void>;
        empty(): Promise<{ purgedCount: number }>;
    };
    search: { query(input: SearchInput): Promise<SearchResult[]> };
    ai: {
        status(): Promise<OllamaStatus>;
        summarize(query: string, projectId?: string | null): Promise<AiSummary>;
        indexSemanticKnowledge(): Promise<SemanticIndexReport>;
        syncSemanticKnowledge(): Promise<{ syncedSources: number; syncedChunks: number }>;
        getSemanticStats(): Promise<SemanticVectorStats>;
        clearSemanticIndex(): Promise<{ deletedChunks: number }>;
        clearSummaryCache(): Promise<{ deletedSummaries: number }>;
        hybridSearch(query: string, projectId?: string | null): Promise<SearchResult[]>;
    };
    capture: {
        save(input: NoteInput): Promise<NoteRecord>;
        saveTask(input: TaskInput & { startTimer?: boolean | undefined }): Promise<TaskRecord>;
        open(): Promise<void>;
    };
    events: {
        onWorkspaceMutated(handler: (topics: WorkspaceMutationTopic[]) => void): () => void;
    };
    settings: { getAll(): Promise<Record<string, unknown>>; set(key: string, value: unknown): Promise<void> };
    vault: {
        status(): Promise<VaultStatus>;
        setup(passphrase: string): Promise<{ recoveryKey: string }>;
        unlock(passphrase: string, recovery?: boolean): Promise<void>;
        lock(): Promise<void>;
        changePassphrase(passphrase: string): Promise<void>;
        configureDeviceUnlock(enabled: boolean): Promise<void>;
        onAutoLock(handler: () => void): () => void;
    };
    backups: {
        create(passphrase: string): Promise<BackupCreationResult | null>;
        restoreAsCopy(secret: string, recovery?: boolean): Promise<string | null>;
        activateRestoreCopy(path: string): Promise<{ staged: boolean; restartRequired: boolean }>;
        getRestoreActivationStatus(): Promise<boolean>;
        rollbackRestoreActivation(): Promise<void>;
        commitRestoreActivation(): Promise<void>;
        chooseExternalDestination(): Promise<{ directory: string; sameVolume: boolean } | null>;
        clearExternalDestination(): Promise<void>;
        chooseOfflineDestination(): Promise<{ directory: string; sameVolume: boolean } | null>;
        clearOfflineDestination(): Promise<void>;
        runAutomaticNow(): Promise<{ triggered: boolean; reason?: string | undefined }>;
    };
    notifications: {
        list(
            filter?: 'all' | 'unread' | 'read' | 'dismissed',
            limit?: number,
            before?: { createdAt: string; id: string },
        ): Promise<NotificationRecord[]>;
        unreadCount(): Promise<number>;
        markRead(id: string): Promise<void>;
        snooze(id: string, minutes: 15 | 60 | 240 | 1440): Promise<void>;
        dismiss(id: string): Promise<void>;
        markAllRead(): Promise<number>;
        deliverDue(): Promise<NotificationDeliveryPayload>;
        sendTest(): Promise<NotificationRecord>;
        onDelivered(handler: (payload: NotificationDeliveryPayload) => void): () => void;
        onOpenTarget(handler: (target: WorkspaceNavigationTarget) => void): () => void;
    };
    operations: {
        listTagsPage(input?: PageRequest): Promise<PageResult<TagRecord>>;
        createTag(name: string, color?: string): Promise<TagRecord>;
        deleteTag(tagId: string): Promise<void>;
        listEntityTags(type: EntityType, id: string): Promise<TagRecord[]>;
        assignTag(type: EntityType, id: string, tagId: string): Promise<void>;
        unassignTag(type: EntityType, id: string, tagId: string): Promise<void>;
        createLink(
            sourceType: EntityType,
            sourceId: string,
            targetType: EntityType,
            targetId: string,
            relationship?: string,
        ): Promise<EntityLinkRecord>;
        listLinksPage(
            type: EntityType,
            id: string,
            input?: PageRequest,
        ): Promise<PageResult<EntityLinkRecord>>;
        removeLink(linkId: string): Promise<void>;
        addDependency(taskId: string, dependsOnTaskId: string): Promise<void>;
        removeDependency(taskId: string, dependsOnTaskId: string): Promise<void>;
        listDependencies(
            taskId: string,
            input?: { dependsOn?: PageRequest | undefined; blocks?: PageRequest | undefined },
        ): Promise<{ dependsOn: PageResult<string>; blocks: PageResult<string> }>;
        createBlocker(
            taskId: string,
            reason: string,
            waitingContactId: string | null,
            followUpAt: string | null,
        ): Promise<TaskBlockerRecord>;
        listBlockersPage(input?: {
            taskId?: string | undefined;
            includeResolved?: boolean | undefined;
            limit?: number | undefined;
            offset?: number | undefined;
        }): Promise<PageResult<TaskBlockerRecord>>;
        resolveBlocker(id: string, resolutionNote?: string): Promise<TaskBlockerRecord>;
        createReminder(
            type: ReminderRecord['entityType'],
            id: string,
            dueAt: string,
            message?: string,
        ): Promise<ReminderRecord>;
        listRemindersPage(input?: {
            entityType?: ReminderRecord['entityType'] | undefined;
            entityId?: string | undefined;
            status?: ReminderRecord['status'] | undefined;
            limit?: number | undefined;
            offset?: number | undefined;
        }): Promise<PageResult<ReminderRecord>>;
        updateReminder(
            id: string,
            action: 'snooze' | 'dismiss' | 'reschedule' | 'cancel',
            dueAt?: string,
            snoozeMinutes?: 15 | 60 | 240 | 1440,
        ): Promise<ReminderRecord>;
        resolveRecordSummaries(
            refs: Array<{ type: EntityType; id: string }>,
        ): Promise<Record<string, RecordSummary>>;
        getProjectGraph(projectId: string, maxNodes?: number): Promise<ProjectGraphData>;
        listTimeEntriesPage(taskId: string, input?: PageRequest): Promise<PageResult<TimeEntryRecord>>;
        addManualTimeEntry(
            taskId: string,
            startedAt: string,
            endedAt: string,
            note?: string,
        ): Promise<TimeEntryRecord>;
        updateTimeEntry(
            entryId: string,
            startedAt: string,
            endedAt: string,
            note?: string,
        ): Promise<TimeEntryRecord>;
        deleteTimeEntry(entryId: string): Promise<void>;
        listActivityPage(input?: PageRequest): Promise<PageResult<ActivityRecord>>;
        listJobsPage(input?: PageRequest): Promise<PageResult<BackgroundJobRecord>>;
        enqueueJob(
            kind: 'search.rebuild' | 'storage.audit' | 'maintenance.optimize',
        ): Promise<BackgroundJobRecord>;
        cancelJob(id: string): Promise<void>;
    };
}
