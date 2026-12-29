export interface McpToolDefinition {
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
}

/** Compact consolidated tool catalog (~13 tools) keeping upfront schema tokens ~75% smaller. */
export const COMPACT_MCP_TOOLS: readonly McpToolDefinition[] = [
    {
        name: 'workspace_pulse',
        description:
            'Compact workspace overview (projects, timer, overdue/blocked counts, 48h activity). Use for vague prompts.',
        inputSchema: {
            type: 'object',
            properties: { timeZone: { type: 'string' } },
        },
    },
    {
        name: 'work_digest',
        description: 'Single-call project or workspace digest (default last_7_days, timezone-safe).',
        inputSchema: {
            type: 'object',
            properties: {
                project: { type: 'string' },
                window: { enum: ['today', 'yesterday', 'last_7_days', 'this_week', 'last_48_hours'] },
                from: { type: 'string' },
                to: { type: 'string' },
                timeZone: { type: 'string' },
            },
        },
    },
    {
        name: 'search',
        description:
            'All-time weighted FTS5 + RRF search across notes, tasks, docs, contacts, projects. Pass 1-4 synonym queries[] for best recall.',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string' },
                queries: { type: 'array', items: { type: 'string' }, maxItems: 4 },
                project: { type: 'string' },
                types: { type: 'array', items: { enum: ['project', 'note', 'task', 'document', 'contact'] } },
                limit: { type: 'integer', minimum: 1, maximum: 50 },
                cursor: { type: 'string' },
                includeArchived: { type: 'boolean' },
                timeZone: { type: 'string' },
            },
            required: ['query'],
        },
    },
    {
        name: 'projects',
        description: 'Manage projects (list, get, create, update, archive, restore, setup_folders).',
        inputSchema: {
            type: 'object',
            properties: {
                action: { enum: ['list', 'get', 'create', 'update', 'archive', 'restore', 'setup_folders'] },
                id: { type: 'string' },
                name: { type: 'string' },
                description: { type: 'string' },
                type: { enum: ['greenfield', 'ongoing'] },
                status: { enum: ['active', 'on_hold', 'completed', 'archived'] },
                slug: { type: 'string' },
                aliases: { type: 'array', items: { type: 'string' } },
                repoPath: { type: 'string' },
                includeArchived: { type: 'boolean' },
            },
            required: ['action'],
        },
    },
    {
        name: 'folders',
        description: 'Manage Notes Explorer folders (list, create, rename, move, delete).',
        inputSchema: {
            type: 'object',
            properties: {
                action: { enum: ['list', 'create', 'rename', 'move', 'delete'] },
                id: { type: 'string' },
                projectId: { type: ['string', 'null'] },
                parentId: { type: ['string', 'null'] },
                name: { type: 'string' },
                mode: { enum: ['reparent_notes', 'trash_notes'] },
            },
            required: ['action'],
        },
    },
    {
        name: 'notes_read',
        description:
            'Read notes safely (list_handles, get, get_outline, get_section, list_versions). Large notes return outline + truncated body.',
        inputSchema: {
            type: 'object',
            properties: {
                action: { enum: ['list_handles', 'get', 'get_outline', 'get_section', 'list_versions'] },
                id: { type: 'string' },
                projectId: { type: ['string', 'null'] },
                heading: { type: 'string' },
                limit: { type: 'integer', minimum: 1, maximum: 50 },
                offset: { type: 'integer', minimum: 0 },
                maxChars: { type: 'integer', minimum: 500, maximum: 24_000 },
                includeArchived: { type: 'boolean' },
            },
            required: ['action'],
        },
    },
    {
        name: 'notes_write',
        description:
            'Create/update/move/pin/trash/restore_version/set_memory_card. Always include summary/keyFacts/searchTerms for recall. Supports expectedVersion (OCC) & idempotencyKey.',
        inputSchema: {
            type: 'object',
            properties: {
                action: {
                    enum: ['create', 'update', 'move', 'pin', 'trash', 'restore_version', 'set_memory_card'],
                },
                id: { type: 'string' },
                projectId: { type: ['string', 'null'] },
                folderId: { type: ['string', 'null'] },
                title: { type: 'string' },
                content: { type: 'string' },
                pinned: { type: 'boolean' },
                version: { type: 'integer' },
                expectedVersion: { type: 'integer' },
                summary: { type: 'string' },
                keyFacts: { type: 'array', items: { type: 'string' } },
                searchTerms: { type: 'array', items: { type: 'string' } },
                lifecycleStatus: {
                    enum: ['active', 'proposed', 'accepted', 'superseded', 'deprecated', 'resolved'],
                },
                supersededById: { type: ['string', 'null'] },
                explicitlyRemovedSecretIds: { type: 'array', items: { type: 'string' } },
                idempotencyKey: { type: 'string' },
            },
            required: ['action'],
        },
    },
    {
        name: 'tasks',
        description:
            'Full task & timer operations (list, get, ready, create, update, trash, start_timer, stop_timer, log_time).',
        inputSchema: {
            type: 'object',
            properties: {
                action: {
                    enum: [
                        'list',
                        'get',
                        'ready',
                        'create',
                        'update',
                        'trash',
                        'start_timer',
                        'stop_timer',
                        'log_time',
                    ],
                },
                id: { type: 'string' },
                projectId: { type: 'string' },
                parentId: { type: ['string', 'null'] },
                title: { type: 'string' },
                description: { type: 'string' },
                status: {
                    enum: ['not_started', 'in_progress', 'blocked', 'waiting', 'completed', 'cancelled'],
                },
                priority: { enum: ['low', 'medium', 'high', 'urgent'] },
                dueDate: { type: ['string', 'null'] },
                estimateMinutes: { type: ['integer', 'null'] },
                durationMinutes: { type: 'integer', minimum: 1 },
                note: { type: 'string' },
                limit: { type: 'integer', minimum: 1, maximum: 50 },
                includeCompleted: { type: 'boolean' },
                idempotencyKey: { type: 'string' },
            },
            required: ['action'],
        },
    },
    {
        name: 'ops',
        description: 'Blockers, dependencies, links, tags, reminders, activity, and templates.',
        inputSchema: {
            type: 'object',
            properties: {
                action: {
                    enum: [
                        'list_blockers',
                        'add_blocker',
                        'resolve_blocker',
                        'add_dependency',
                        'remove_dependency',
                        'create_link',
                        'list_links',
                        'remove_link',
                        'list_tags',
                        'create_tag',
                        'assign_tag',
                        'unassign_tag',
                        'list_reminders',
                        'create_reminder',
                        'list_activity',
                        'list_templates',
                    ],
                },
                id: { type: 'string' },
                taskId: { type: 'string' },
                dependsOnTaskId: { type: 'string' },
                reason: { type: 'string' },
                waitingContactId: { type: ['string', 'null'] },
                followUpAt: { type: ['string', 'null'] },
                sourceType: { enum: ['project', 'note', 'task', 'document', 'contact'] },
                sourceId: { type: 'string' },
                targetType: { enum: ['project', 'note', 'task', 'document', 'contact'] },
                targetId: { type: 'string' },
                relationship: { type: 'string' },
                name: { type: 'string' },
                color: { type: 'string' },
                tagId: { type: 'string' },
                dueAt: { type: 'string' },
                message: { type: 'string' },
                limit: { type: 'integer', minimum: 1, maximum: 50 },
            },
            required: ['action'],
        },
    },
    {
        name: 'contacts_docs',
        description:
            'Contacts CRUD & bounded document reads (search inside large PDFs/docs instead of full dumps).',
        inputSchema: {
            type: 'object',
            properties: {
                action: {
                    enum: [
                        'list_contacts',
                        'create_contact',
                        'update_contact',
                        'trash_contact',
                        'list_docs',
                        'read_doc_chunk',
                    ],
                },
                id: { type: 'string' },
                projectId: { type: ['string', 'null'] },
                name: { type: 'string' },
                role: { type: 'string' },
                company: { type: 'string' },
                email: { type: 'string' },
                notes: { type: 'string' },
                offset: { type: 'integer', minimum: 0 },
                maxChars: { type: 'integer', minimum: 500, maximum: 16_000 },
                limit: { type: 'integer', minimum: 1, maximum: 50 },
            },
            required: ['action'],
        },
    },
    {
        name: 'secrets_meta',
        description:
            'List Vault secret block metadata ONLY (never plaintext values) or generate redacted .env.example template.',
        inputSchema: {
            type: 'object',
            properties: {
                action: { enum: ['list_meta', 'request_reveal'] },
                projectId: { type: ['string', 'null'] },
                secretBlockId: { type: 'string' },
                reason: { type: 'string' },
            },
            required: ['action'],
        },
    },
    {
        name: 'auto_capture',
        description:
            'Automatically file decisions (adr), proposals (rfc), tasks, blockers, reminders, postmortems, meetings, runbooks, or time entries with templates, tags, folder routing, dedup, and memory cards.',
        inputSchema: {
            type: 'object',
            properties: {
                projectHint: { type: ['string', 'null'] },
                eventType: {
                    enum: [
                        'adr',
                        'rfc',
                        'bug_report',
                        'postmortem',
                        'meeting',
                        'runbook',
                        'task',
                        'blocker',
                        'reminder',
                        'time_entry',
                    ],
                },
                title: { type: 'string' },
                content: { type: 'string' },
                summary: { type: 'string' },
                keyFacts: { type: 'array', items: { type: 'string' } },
                searchTerms: { type: 'array', items: { type: 'string' } },
                tags: { type: 'array', items: { type: 'string' } },
                priority: { enum: ['low', 'medium', 'high', 'urgent'] },
                dueDate: { type: ['string', 'null'] },
                reminderDueAt: { type: ['string', 'null'] },
                waitingContactName: { type: ['string', 'null'] },
                taskId: { type: ['string', 'null'] },
                durationMinutes: { type: ['integer', 'null'] },
                supersedesNoteId: { type: ['string', 'null'] },
                idempotencyKey: { type: 'string' },
            },
            required: ['eventType', 'title', 'content'],
        },
    },
    {
        name: 'trash',
        description: 'Inspect Trash, restore soft-deleted items, or queue approval-gated permanent purge.',
        inputSchema: {
            type: 'object',
            properties: {
                action: { enum: ['list', 'restore', 'request_purge'] },
                entityType: { enum: ['project', 'note', 'task', 'document', 'contact'] },
                entityId: { type: 'string' },
                targetProjectId: { type: ['string', 'null'] },
                limit: { type: 'integer', minimum: 1, maximum: 50 },
            },
            required: ['action'],
        },
    },
];
