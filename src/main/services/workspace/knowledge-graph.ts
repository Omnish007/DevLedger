import type Database from 'better-sqlite3';
import type {
    EntityType,
    ProjectGraphData,
    ProjectGraphEdge,
    ProjectGraphNode,
} from '../../../shared/contracts.js';

export const DEFAULT_PROJECT_GRAPH_NODE_LIMIT = 250;

function makeNodeKey(type: EntityType, id: string): string {
    return `${type}:${id}`;
}

function edgeSignature(
    edge: Pick<ProjectGraphEdge, 'sourceKey' | 'targetKey' | 'kind' | 'relationship'>,
): string {
    return `${edge.kind}|${edge.relationship}|${edge.sourceKey}->${edge.targetKey}`;
}

/**
 * Builds a bounded knowledge graph for an active project combining hierarchy,
 * task dependencies, active blockers, project contacts, explicit links, and `@mentions`.
 */
export function buildProjectKnowledgeGraph(
    db: Database.Database,
    projectId: string,
    maxNodes = DEFAULT_PROJECT_GRAPH_NODE_LIMIT,
): ProjectGraphData {
    const bound = Math.max(10, Math.min(maxNodes, 500));
    const project = db
        .prepare('SELECT id, name, type, status FROM projects WHERE id = ? AND deleted_at IS NULL')
        .get(projectId) as { id: string; name: string; type: string; status: string } | undefined;
    if (!project) throw new Error('Project not found.');

    const nodeMap = new Map<string, ProjectGraphNode>();
    const edgeMap = new Map<string, ProjectGraphEdge>();

    const projectKey = makeNodeKey('project', project.id);
    nodeMap.set(projectKey, {
        key: projectKey,
        id: project.id,
        type: 'project',
        title: project.name,
        subtitle: `${project.type} · ${project.status}`,
        projectId: project.id,
        status: project.status,
    });

    const addEdge = (edge: ProjectGraphEdge) => {
        if (edge.sourceKey === edge.targetKey) return;
        const sig = edgeSignature(edge);
        if (!edgeMap.has(sig)) edgeMap.set(sig, edge);
    };

    const rowLimit = Math.max(1, bound - 1);
    const noteRows = db
        .prepare(
            `SELECT id, CASE WHEN locked = 1 THEN 'Locked note' ELSE title END AS title,
             locked, updated_at FROM notes
             WHERE project_id = ? AND deleted_at IS NULL
             ORDER BY updated_at DESC, id DESC LIMIT ?`,
        )
        .all(projectId, rowLimit) as Array<{ id: string; title: string; locked: number; updated_at: string }>;

    const taskRows = db
        .prepare(
            `SELECT id, parent_id, title, status, priority, updated_at FROM tasks
             WHERE project_id = ? AND deleted_at IS NULL
             ORDER BY updated_at DESC, id DESC LIMIT ?`,
        )
        .all(projectId, rowLimit) as Array<{
        id: string;
        parent_id: string | null;
        title: string;
        status: string;
        priority: string;
        updated_at: string;
    }>;

    const docRows = db
        .prepare(
            `SELECT id, title, extension, status, updated_at FROM documents
             WHERE project_id = ? AND deleted_at IS NULL
             ORDER BY updated_at DESC, id DESC LIMIT ?`,
        )
        .all(projectId, rowLimit) as Array<{
        id: string;
        title: string;
        extension: string;
        status: string;
        updated_at: string;
    }>;

    const contactRows = db
        .prepare(
            `SELECT c.id, c.name, c.role, c.company, c.updated_at
             FROM contacts c
             JOIN project_contacts pc ON pc.contact_id = c.id
             WHERE pc.project_id = ? AND c.deleted_at IS NULL
             ORDER BY c.updated_at DESC, c.id DESC LIMIT ?`,
        )
        .all(projectId, rowLimit) as Array<{
        id: string;
        name: string;
        role: string;
        company: string;
        updated_at: string;
    }>;

    const candidates: Array<{
        updatedAt: string;
        node: ProjectGraphNode;
        parentKey?: string | null;
        edgeKind: ProjectGraphEdge['kind'];
        edgeLabel: string;
    }> = [];

    for (const n of noteRows) {
        candidates.push({
            updatedAt: n.updated_at,
            node: {
                key: makeNodeKey('note', n.id),
                id: n.id,
                type: 'note',
                title: n.title || 'Untitled note',
                subtitle: n.locked ? 'Vault locked' : 'Note',
                projectId,
                status: n.locked ? 'locked' : 'open',
            },
            edgeKind: 'hierarchy',
            edgeLabel: 'in project',
        });
    }

    for (const t of taskRows) {
        candidates.push({
            updatedAt: t.updated_at,
            node: {
                key: makeNodeKey('task', t.id),
                id: t.id,
                type: 'task',
                title: t.title,
                subtitle: `${t.status.replaceAll('_', ' ')} · ${t.priority}`,
                projectId,
                status: t.status,
            },
            parentKey: t.parent_id ? makeNodeKey('task', t.parent_id) : null,
            edgeKind: 'hierarchy',
            edgeLabel: t.parent_id ? 'subtask' : 'in project',
        });
    }

    for (const d of docRows) {
        candidates.push({
            updatedAt: d.updated_at,
            node: {
                key: makeNodeKey('document', d.id),
                id: d.id,
                type: 'document',
                title: d.title,
                subtitle: d.extension ? `${d.extension.toUpperCase()} document` : 'Document',
                projectId,
                status: d.status,
            },
            edgeKind: 'hierarchy',
            edgeLabel: 'in project',
        });
    }

    for (const c of contactRows) {
        candidates.push({
            updatedAt: c.updated_at,
            node: {
                key: makeNodeKey('contact', c.id),
                id: c.id,
                type: 'contact',
                title: c.name,
                subtitle: [c.role?.replaceAll('_', ' '), c.company].filter(Boolean).join(' · ') || 'Contact',
                projectId,
            },
            edgeKind: 'contact',
            edgeLabel: 'member',
        });
    }

    candidates.sort((a, b) =>
        a.updatedAt === b.updatedAt
            ? a.node.key < b.node.key
                ? -1
                : a.node.key > b.node.key
                  ? 1
                  : 0
            : a.updatedAt > b.updatedAt
              ? -1
              : 1,
    );

    const counts = db
        .prepare(
            `SELECT
                (SELECT count(*) FROM notes WHERE project_id = ? AND deleted_at IS NULL) +
                (SELECT count(*) FROM tasks WHERE project_id = ? AND deleted_at IS NULL) +
                (SELECT count(*) FROM documents WHERE project_id = ? AND deleted_at IS NULL) +
                (SELECT count(*) FROM contacts c JOIN project_contacts pc ON pc.contact_id = c.id WHERE pc.project_id = ? AND c.deleted_at IS NULL) AS total`,
        )
        .get(projectId, projectId, projectId, projectId) as { total: number };
    const totalAvailableNodes = 1 + Number(counts.total);
    const truncated = totalAvailableNodes > bound;
    const acceptedCandidates = candidates.slice(0, Math.max(0, bound - 1));

    for (const entry of acceptedCandidates) {
        nodeMap.set(entry.node.key, entry.node);
    }

    for (const entry of acceptedCandidates) {
        const sourceKey = entry.parentKey && nodeMap.has(entry.parentKey) ? entry.parentKey : projectKey;
        addEdge({
            id: `hier:${sourceKey}->${entry.node.key}`,
            sourceKey,
            targetKey: entry.node.key,
            relationship: sourceKey === projectKey ? entry.edgeLabel : 'subtask',
            kind: entry.edgeKind,
        });
    }

    const taskIds = acceptedCandidates.filter((c) => c.node.type === 'task').map((c) => c.node.id);
    if (taskIds.length > 0) {
        const placeholders = taskIds.map(() => '?').join(',');
        const deps = db
            .prepare(
                `SELECT task_id, depends_on_task_id FROM task_dependencies
                 WHERE task_id IN (${placeholders}) AND depends_on_task_id IN (${placeholders})`,
            )
            .all(...taskIds, ...taskIds) as Array<{ task_id: string; depends_on_task_id: string }>;
        for (const dep of deps) {
            const sKey = makeNodeKey('task', dep.task_id);
            const tKey = makeNodeKey('task', dep.depends_on_task_id);
            if (nodeMap.has(sKey) && nodeMap.has(tKey)) {
                addEdge({
                    id: `dep:${dep.task_id}->${dep.depends_on_task_id}`,
                    sourceKey: sKey,
                    targetKey: tKey,
                    relationship: 'depends on',
                    kind: 'dependency',
                });
            }
        }

        const blockers = db
            .prepare(
                `SELECT id, task_id, waiting_contact_id FROM task_blockers
                 WHERE task_id IN (${placeholders}) AND resolved_at IS NULL AND waiting_contact_id IS NOT NULL`,
            )
            .all(...taskIds) as Array<{ id: string; task_id: string; waiting_contact_id: string }>;
        for (const blocker of blockers) {
            const tKey = makeNodeKey('task', blocker.task_id);
            const cKey = makeNodeKey('contact', blocker.waiting_contact_id);
            if (nodeMap.has(tKey) && nodeMap.has(cKey)) {
                addEdge({
                    id: `blk:${blocker.id}`,
                    sourceKey: tKey,
                    targetKey: cKey,
                    relationship: 'waiting on',
                    kind: 'blocker',
                });
            }
        }
    }

    const entityIdsByType: Record<EntityType, string[]> = {
        project: [projectId],
        note: acceptedCandidates.filter((c) => c.node.type === 'note').map((c) => c.node.id),
        task: taskIds,
        document: acceptedCandidates.filter((c) => c.node.type === 'document').map((c) => c.node.id),
        contact: acceptedCandidates.filter((c) => c.node.type === 'contact').map((c) => c.node.id),
    };

    const linkCandidates: Array<{
        id: string;
        source_type: EntityType;
        source_id: string;
        target_type: EntityType;
        target_id: string;
        relationship: string;
    }> = [];

    for (const [type, ids] of Object.entries(entityIdsByType) as Array<[EntityType, string[]]>) {
        if (!ids.length) continue;
        const ph = ids.map(() => '?').join(',');
        const rows = db
            .prepare(
                `SELECT id, source_type, source_id, target_type, target_id, relationship
                 FROM entity_links
                 WHERE (source_type = ? AND source_id IN (${ph}))
                    OR (target_type = ? AND target_id IN (${ph}))
                 LIMIT 400`,
            )
            .all(type, ...ids, type, ...ids) as typeof linkCandidates;
        linkCandidates.push(...rows);
    }

    for (const link of linkCandidates) {
        const sKey = makeNodeKey(link.source_type, link.source_id);
        const tKey = makeNodeKey(link.target_type, link.target_id);
        if (!nodeMap.has(sKey) || !nodeMap.has(tKey)) continue;
        addEdge({
            id: `lnk:${link.id}`,
            sourceKey: sKey,
            targetKey: tKey,
            relationship: link.relationship,
            kind: link.relationship === 'mention' ? 'mention' : 'link',
        });
    }

    return {
        projectId,
        nodes: Array.from(nodeMap.values()),
        edges: Array.from(edgeMap.values()),
        truncated,
        totalAvailableNodes,
    };
}
