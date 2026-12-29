import type { z } from 'zod';

export type ProjectStatus = 'active' | 'on_hold' | 'completed' | 'archived';
export type ProjectType = 'greenfield' | 'ongoing';
export type ProjectDeleteMode = 'detach' | 'cascade';

export interface ProjectDeleteResult {
    mode: ProjectDeleteMode;
    deletedTasks: number;
    deletedNotes: number;
    deletedDocuments: number;
    deletedFolders: number;
    detachedTasks: number;
    detachedNotes: number;
    detachedDocuments: number;
    detachedFolders: number;
    detachedLockedNotes: number;
}
export type TaskStatus = 'not_started' | 'in_progress' | 'blocked' | 'waiting' | 'completed' | 'cancelled';
export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';
export type DocumentStatus =
    'queued' | 'extracting' | 'ocr_required' | 'indexed' | 'failed' | 'needs_attention';

export interface PageRequest {
    limit?: number | undefined;
    offset?: number | undefined;
    query?: string | undefined;
    projectId?: string | null | undefined;
    status?: TaskStatus | undefined;
    includeArchived?: boolean | undefined;
    includeCompleted?: boolean | undefined;
    includeLocked?: boolean | undefined;
}

export interface PageResult<T> {
    items: T[];
    total: number;
    limit: number;
    offset: number;
    hasMore: boolean;
}

export type EntityType = 'project' | 'note' | 'task' | 'document' | 'contact';

export type WorkspaceViewId =
    'dashboard' | 'projects' | 'notes' | 'tasks' | 'documents' | 'contacts' | 'trash' | 'search' | 'settings';

export type WorkspaceMutationTopic =
    | 'project'
    | 'task'
    | 'note'
    | 'document'
    | 'contact'
    | 'vault'
    | 'timer'
    | 'template'
    | 'trash'
    | 'tag'
    | 'link'
    | 'settings'
    | 'mcp';

export interface WorkspaceNavigationTarget {
    view: WorkspaceViewId;
    recordId?: string;
    projectId?: string | null;
    tag?: string;
    action?: 'new-task' | 'new-note' | undefined;
    settingsSection?: 'general' | 'templates' | 'vault' | 'backups' | 'mcp' | 'ai' | 'system' | undefined;
}

export interface BulkFailureItem {
    id: string;
    title?: string | undefined;
    reason: string;
}

export interface BulkActionResult {
    requested: number;
    succeededIds: string[];
    failed: BulkFailureItem[];
    summary: string;
}

export interface RecordSummary {
    id: string;
    type: EntityType;
    title: string;
    subtitle: string;
    projectId: string | null;
    status?: string;
}

export type InferSchema<T extends z.ZodType> = z.infer<T>;
