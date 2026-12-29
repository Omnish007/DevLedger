import type { DocumentStatus, ProjectStatus, ProjectType, TaskPriority, TaskStatus } from './common.ts';
import type { ActivityRecord, EntityLinkRecord, ReminderRecord } from './operations.ts';

export interface ContactRecord {
    id: string;
    name: string;
    role: string;
    company: string;
    email: string;
    phone: string;
    notes: string;
    customAttributes: Record<string, string>;
    projectIds: string[];
    createdAt: string;
    updatedAt: string;
}

export interface ContactInput {
    name: string;
    role?: string | undefined;
    company?: string | undefined;
    email?: string | undefined;
    phone?: string | undefined;
    notes?: string | undefined;
    customAttributes?: Record<string, string> | undefined;
    projectId?: string | null | undefined;
}

export interface ProjectImportResult {
    projectId: string;
    projectName: string;
    lockedNotesSkipped: number;
    imported: {
        contacts: number;
        notes: number;
        tasks: number;
        documents: number;
        tags: number;
        links: number;
        timeEntries: number;
        reminders: number;
    };
}

export interface ProjectRecord {
    id: string;
    name: string;
    description: string;
    type: ProjectType;
    status: ProjectStatus;
    slug?: string | null | undefined;
    aliases?: string[] | undefined;
    cloudMcpAllowed?: boolean | undefined;
    repoPath?: string | null | undefined;
    createdAt: string;
    updatedAt: string;
    taskCount: number;
    openTaskCount: number;
    noteCount: number;
}

export interface ProtectedNoteRecord {
    id: string;
    projectId: string | null;
    title: string;
    content: string;
    createdAt: string;
    updatedAt: string;
    locked: true;
}

export interface NoteRecord {
    id: string;
    projectId: string | null;
    folderId?: string | null | undefined;
    title: string;
    content: string;
    contentVersion?: number | undefined;
    isPinned?: boolean | undefined;
    sortOrder?: number | null | undefined;
    aiSummary?: string | undefined;
    aiKeyFacts?: string[] | undefined;
    aiSearchTerms?: string[] | undefined;
    lifecycleStatus?:
        'active' | 'proposed' | 'accepted' | 'superseded' | 'deprecated' | 'resolved' | undefined;
    supersededById?: string | null | undefined;
    metaStale?: boolean | undefined;
    createdAt: string;
    updatedAt: string;
    locked: boolean;
    archivedAt?: string | null | undefined;
}

export interface TaskRecord {
    id: string;
    projectId: string | null;
    parentId: string | null;
    title: string;
    description: string;
    status: TaskStatus;
    priority: TaskPriority;
    dueAt: string | null;
    dueDate: string | null;
    estimateMinutes: number | null;
    createdAt: string;
    updatedAt: string;
    archivedAt?: string | null | undefined;
}

export interface DocumentRecord {
    id: string;
    projectId: string | null;
    title: string;
    originalName: string;
    mediaType: string;
    extension: string;
    sizeBytes: number;
    status: DocumentStatus;
    createdAt: string;
    extractedText: string;
    extractionError: string | null;
    encrypted: boolean;
    archivedAt?: string | null | undefined;
}

export interface NoteTemplateInput {
    name: string;
    category?: string | undefined;
    description?: string | undefined;
    contentMarkdown: string;
}

export interface NoteTemplateRecord {
    id: string;
    name: string;
    category: string;
    description: string;
    contentMarkdown: string;
    keywords: string[];
    builtIn: boolean;
    createdAt: string;
    updatedAt: string;
}

export interface TaskFromNoteInput {
    noteId: string;
    projectId: string;
    title: string;
    description?: string | undefined;
    priority?: TaskPriority | undefined;
    dueDate?: string | null | undefined;
    sourceBlockId?: string | undefined;
    sourceSnippet?: string | undefined;
    allowDuplicate?: boolean | undefined;
}

export interface TaskFromNoteResult {
    task: TaskRecord;
    link: EntityLinkRecord;
    duplicateOfTaskId?: string | undefined;
}

export type BulkTaskAction =
    | { type: 'status'; status: TaskStatus }
    | { type: 'move_project'; projectId: string }
    | { type: 'add_tag'; tagId: string }
    | { type: 'remove_tag'; tagId: string }
    | { type: 'archive'; archived: boolean }
    | { type: 'delete' };

export type BulkNoteAction =
    | { type: 'move_project'; projectId: string | null }
    | { type: 'add_tag'; tagId: string }
    | { type: 'remove_tag'; tagId: string }
    | { type: 'archive'; archived: boolean }
    | { type: 'delete' };

export type BulkDocumentAction =
    | { type: 'move_project'; projectId: string | null }
    | { type: 'add_tag'; tagId: string }
    | { type: 'remove_tag'; tagId: string }
    | { type: 'archive'; archived: boolean }
    | { type: 'delete' };

export interface SearchResult {
    id: string;
    type: 'project' | 'note' | 'task' | 'document' | 'contact';
    title: string;
    excerpt: string;
    projectId: string | null;
    updatedAt: string;
    archived?: boolean | undefined;
    folderPath?: string | null | undefined;
    summary?: string | undefined;
    keyFacts?: string[] | undefined;
    lifecycleStatus?: string | undefined;
    supersededById?: string | null | undefined;
    metaStale?: boolean | undefined;
    linkedHints?: string[] | undefined;
}

export interface ActiveTimerRecord {
    taskId: string;
    startedAt: string;
    lastHeartbeatAt: string | null;
    recoveryRequired: boolean;
}

export interface TaskRelationSummary {
    dependsOnOpen: number;
    dependsOnTotal: number;
    blocksCount: number;
    linkCount: number;
    activeBlockerId: string | null;
    activeBlockerReason: string | null;
    waitingContactId: string | null;
    waitingContactName: string | null;
    blockerFollowUpAt: string | null;
    firstPrereqId: string | null;
    firstPrereqTitle: string | null;
}

export interface DashboardBlockedItem {
    task: TaskRecord;
    blockerId: string;
    reason: string;
    waitingContactId: string | null;
    waitingContactName: string | null;
    followUpAt: string | null;
}

export interface DashboardReminderItem {
    id: string;
    entityType: 'task' | 'project' | 'contact' | 'note';
    entityId: string;
    entityTitle: string;
    projectId: string | null;
    dueAt: string;
    status: ReminderRecord['status'];
    message: string;
}

export interface DashboardChecklistItem {
    noteId: string;
    noteTitle: string;
    projectId: string | null;
    text: string;
    updatedAt: string;
}

export interface DashboardActiveTimerDetail {
    taskId: string;
    taskTitle: string;
    projectId: string | null;
    startedAt: string;
    recoveryRequired: boolean;
}

export interface DashboardSummary {
    activeProjects: number;
    openTasks: number;
    overdueTasks: number;
    blockedTasks: number;
    recentNotes: NoteRecord[];
    upcomingTasks: TaskRecord[];
    activeTimers: number;
    pendingDocuments: number;
    overdueTaskItems: TaskRecord[];
    blockedItems: DashboardBlockedItem[];
    waitingTasks: TaskRecord[];
    readyTasks: TaskRecord[];
    dueReminders: DashboardReminderItem[];
    noteActionItems: DashboardChecklistItem[];
    activeTimerDetail: DashboardActiveTimerDetail | null;
    attentionDocumentCount: number;
    recentActivity: ActivityRecord[];
}

export interface NoteInput {
    projectId?: string | null | undefined;
    folderId?: string | null | undefined;
    title: string;
    content: string;
    isPinned?: boolean | undefined;
    expectedVersion?: number | undefined;
    aiSummary?: string | undefined;
    aiKeyFacts?: string[] | undefined;
    aiSearchTerms?: string[] | undefined;
    lifecycleStatus?:
        'active' | 'proposed' | 'accepted' | 'superseded' | 'deprecated' | 'resolved' | undefined;
    supersededById?: string | null | undefined;
    explicitlyRemovedSecretIds?: string[] | undefined;
}

export interface ProjectInput {
    name: string;
    description?: string | undefined;
    type: ProjectType;
    slug?: string | null | undefined;
    aliases?: string[] | undefined;
    cloudMcpAllowed?: boolean | undefined;
    repoPath?: string | null | undefined;
}

export interface TaskInput {
    projectId: string;
    parentId?: string | null | undefined;
    title: string;
    description?: string | undefined;
    priority?: TaskPriority | undefined;
    dueAt?: string | null | undefined;
    dueDate?: string | null | undefined;
    estimateMinutes?: number | null | undefined;
}

export interface SearchInput {
    query: string;
    queries?: string[] | undefined;
    projectId?: string | null | undefined;
    types?: Array<SearchResult['type']> | undefined;
    limit?: number | undefined;
    includeArchived?: boolean | undefined;
    timeZone?: string | undefined;
}

export interface ImportResult {
    document: DocumentRecord;
    warning?: string;
}

export interface AppMetadata {
    appName: string;
    version: string;
    dataDirectory: string;
    platform: string;
}
