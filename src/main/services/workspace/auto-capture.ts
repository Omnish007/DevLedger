import type Database from 'better-sqlite3';
import type { ActorContext, AutoCaptureInput, AutoCaptureResult } from '../../../shared/contracts.js';
import { scanForPlaintextSecrets } from '../../../domain/secret-scanner.ts';
import { findBuiltInTemplate } from '../../../domain/note-templates.ts';
import { resolveProjectHint } from './digests.ts';
import { ensureFolderPath } from './note-folders.ts';
import type { WorkspaceService } from '../workspace.ts';
import { WorkspaceOperationsService } from '../operations.ts';

const FOLDER_BY_EVENT: Record<string, string> = {
    adr: 'Architecture/ADRs',
    rfc: 'Architecture/RFCs',
    bug_report: 'Engineering/Bugs',
    postmortem: 'Operations/Postmortems',
    meeting: 'Meetings',
    runbook: 'Runbooks',
};

const TEMPLATE_BY_EVENT: Record<string, string> = {
    adr: 'builtin:adr',
    rfc: 'builtin:rfc',
    bug_report: 'builtin:bug-report',
    postmortem: 'builtin:postmortem',
};

function nextAdrNumber(db: Database.Database, projectId: string | null): string {
    const row = db
        .prepare(
            `SELECT count(*) AS n FROM notes
             WHERE deleted_at IS NULL AND coalesce(project_id, '') = coalesce(?, '')
               AND title GLOB 'ADR-[0-9]*'`,
        )
        .get(projectId) as { n: number };
    return `ADR-${String(Number(row.n) + 1).padStart(3, '0')}`;
}

function findRecentDuplicate(
    db: Database.Database,
    table: 'notes' | 'tasks',
    projectId: string | null,
    title: string,
): { id: string; title: string } | null {
    const since = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
    const row = db
        .prepare(
            `SELECT id, title FROM ${table}
             WHERE deleted_at IS NULL AND coalesce(project_id, '') = coalesce(?, '')
               AND lower(trim(title)) = lower(trim(?)) AND created_at >= ?
             ORDER BY created_at DESC LIMIT 1`,
        )
        .get(projectId, title, since) as { id: string; title: string } | undefined;
    return row ?? null;
}

/**
 * Deterministic, transactional Auto-Ledger capture engine.
 * Routes structured intents (ADR, RFC, Task, Blocker, Reminder, Time Entry) into the right
 * folder/template/tags/memory-card with duplicate detection and secret-leak blocking.
 */
export function executeAutoCapture(
    db: Database.Database,
    workspace: WorkspaceService,
    input: AutoCaptureInput,
    actor: ActorContext,
    scope: { cloudMcpOnly?: boolean; allowedProjectIds?: string[] | null } = {},
): AutoCaptureResult {
    const leaks = scanForPlaintextSecrets(
        [input.title, input.content, input.summary ?? '', ...(input.keyFacts ?? [])].join('\n'),
    );
    if (leaks.length > 0) {
        throw new Error(
            `Blocked plaintext secret (${leaks.map((l) => l.label).join(', ')}). Route credentials through Vault Secret Blocks instead of ordinary notes.`,
        );
    }

    let projectId: string | null = null;
    if (input.projectHint) {
        const res = resolveProjectHint(db, input.projectHint, scope);
        if (!res.ok) {
            if (res.error === 'ambiguous_project') {
                throw new Error(
                    `Ambiguous project “${input.projectHint}”. Candidates: ${res.candidates.map((c) => c.name).join(', ')}.`,
                );
            }
            throw new Error(`Project “${input.projectHint}” not found.`);
        }
        projectId = res.project.id;
    }

    const operations = new WorkspaceOperationsService(db);
    const warnings: string[] = [];
    const tagsToAssign = [...new Set([input.eventType.replace('_', '-'), ...(input.tags ?? [])])].slice(0, 8);

    const assignTags = (entityType: 'note' | 'task', entityId: string) => {
        for (const tagName of tagsToAssign) {
            const clean = tagName.trim().toLowerCase();
            if (!clean) continue;
            const existing = db.prepare('SELECT id FROM tags WHERE name = ? COLLATE NOCASE').get(clean) as
                { id: string } | undefined;
            const tag =
                existing ?? operations.createTag(clean, input.eventType === 'adr' ? 'blue' : 'neutral');
            try {
                operations.assignTag(entityType, entityId, tag.id);
            } catch {
                /* Already assigned. */
            }
        }
    };

    const runTx = db.transaction((): AutoCaptureResult => {
        if (input.eventType === 'task') {
            if (!projectId) throw new Error('Tasks require a projectHint matching an active project.');
            const dup = findRecentDuplicate(db, 'tasks', projectId, input.title);
            if (dup) {
                return {
                    receipt: `↺ Existing recent task reused: "${dup.title}"`,
                    action: 'deduplicated',
                    entityType: 'task',
                    entityId: dup.id,
                    projectId,
                    tags: [],
                    warnings: ['Skipped duplicate task created within the last 14 days.'],
                };
            }
            const task = workspace.createTask({
                projectId,
                title: input.title.trim(),
                description: input.content,
                priority: input.priority ?? 'medium',
                dueDate: input.dueDate ?? null,
            });
            assignTags('task', task.id);
            return {
                receipt: `✓ Logged task "${task.title}"`,
                action: 'created',
                entityType: 'task',
                entityId: task.id,
                projectId,
                tags: tagsToAssign,
                warnings,
            };
        }

        if (input.eventType === 'blocker') {
            if (!input.taskId) throw new Error('Blockers require taskId.');
            let contactId: string | null = null;
            if (input.waitingContactName) {
                const found = db
                    .prepare(
                        'SELECT id FROM contacts WHERE deleted_at IS NULL AND lower(name) = lower(?) LIMIT 1',
                    )
                    .get(input.waitingContactName.trim()) as { id: string } | undefined;
                if (found) contactId = found.id;
                else {
                    const created = workspace.createContact({
                        name: input.waitingContactName.trim(),
                        projectId,
                    });
                    contactId = created.id;
                }
            }
            const blocker = operations.createBlocker(
                input.taskId,
                input.content || input.title,
                contactId,
                input.reminderDueAt ?? null,
            );
            if (input.reminderDueAt) {
                operations.createReminder(
                    'task',
                    input.taskId,
                    input.reminderDueAt,
                    `Follow up: ${input.title}`,
                );
            }
            return {
                receipt: `✓ Logged blocker "${input.title}"${input.waitingContactName ? ` (waiting on ${input.waitingContactName})` : ''}`,
                action: 'created',
                entityType: 'blocker',
                entityId: blocker.id,
                projectId,
                tags: [],
                warnings,
            };
        }

        if (input.eventType === 'reminder') {
            if (!input.reminderDueAt) throw new Error('Reminders require reminderDueAt (ISO timestamp).');
            const targetType = input.taskId ? 'task' : projectId ? 'project' : null;
            const targetId = input.taskId ?? projectId;
            if (!targetType || !targetId) {
                throw new Error('Reminders require taskId or projectHint.');
            }
            const rem = operations.createReminder(targetType, targetId, input.reminderDueAt, input.title);
            return {
                receipt: `✓ Scheduled reminder "${input.title}" for ${input.reminderDueAt.slice(0, 16)}`,
                action: 'created',
                entityType: 'reminder',
                entityId: rem.id,
                projectId,
                tags: [],
                warnings,
            };
        }

        if (input.eventType === 'time_entry') {
            if (!input.taskId || !input.durationMinutes || input.durationMinutes <= 0) {
                throw new Error('Time entries require taskId and positive durationMinutes.');
            }
            const endedAt = new Date();
            const startedAt = new Date(endedAt.getTime() - input.durationMinutes * 60_000);
            const entry = operations.addManualTimeEntry(
                input.taskId,
                startedAt.toISOString(),
                endedAt.toISOString(),
                input.title || input.content,
            );
            return {
                receipt: `✓ Logged ${input.durationMinutes}m time entry`,
                action: 'created',
                entityType: 'time_entry',
                entityId: entry.id,
                projectId,
                tags: [],
                warnings,
            };
        }

        // Note-based captures (ADR, RFC, bug_report, postmortem, meeting, runbook).
        const folderPath = FOLDER_BY_EVENT[input.eventType] ?? 'Notes';
        const title =
            input.eventType === 'adr' && !/^ADR-\d+/i.test(input.title.trim())
                ? `${nextAdrNumber(db, projectId)}: ${input.title.trim()}`
                : input.title.trim();
        const dup = findRecentDuplicate(db, 'notes', projectId, title);
        if (dup) {
            return {
                receipt: `↺ Existing recent note reused: "${dup.title}"`,
                action: 'deduplicated',
                entityType: 'note',
                entityId: dup.id,
                projectId,
                folderPath,
                tags: [],
                warnings: ['Skipped duplicate note created within the last 14 days.'],
            };
        }
        const folder = ensureFolderPath(db, projectId, folderPath);
        const tplId = TEMPLATE_BY_EVENT[input.eventType];
        const tpl = tplId ? findBuiltInTemplate(tplId) : undefined;
        const body = input.content.trim() || tpl?.contentMarkdown || '';
        const note = workspace.createNote(
            {
                projectId,
                folderId: folder.id,
                title,
                content: body,
                aiSummary: input.summary ?? body.slice(0, 200),
                aiKeyFacts: input.keyFacts ?? [],
                aiSearchTerms: input.searchTerms ?? tagsToAssign,
                lifecycleStatus:
                    input.eventType === 'adr'
                        ? 'accepted'
                        : input.eventType === 'rfc'
                          ? 'proposed'
                          : 'active',
            },
            actor,
        );
        assignTags('note', note.id);
        if (input.supersedesNoteId) {
            db.prepare(
                `UPDATE notes SET lifecycle_status = 'superseded', superseded_by_id = ? WHERE id = ? AND deleted_at IS NULL`,
            ).run(note.id, input.supersedesNoteId);
            try {
                operations.createLink('note', note.id, 'note', input.supersedesNoteId, 'supersedes');
            } catch {
                /* Link already present or target missing. */
            }
        }
        return {
            receipt: `✓ Logged "${note.title}" in ${folderPath}`,
            action: 'created',
            entityType: 'note',
            entityId: note.id,
            projectId,
            folderPath,
            tags: tagsToAssign,
            warnings,
        };
    });

    return runTx.immediate();
}
