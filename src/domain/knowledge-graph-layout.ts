import type { ProjectGraphEdge, ProjectGraphNode } from '../shared/contracts.js';

export interface PositionedGraphNode extends ProjectGraphNode {
    x: number;
    y: number;
}

const RING_RADIUS_BY_TYPE: Record<ProjectGraphNode['type'], number> = {
    project: 0,
    note: 205,
    task: 315,
    document: 390,
    contact: 430,
};

/**
 * Deterministic, bounded cluster layout avoiding runtime heavy graph solver libraries
 * and keeping large project graphs responsive inside SVG/Canvas views.
 */
export function layoutProjectKnowledgeGraph(
    nodes: readonly ProjectGraphNode[],
    edges: readonly ProjectGraphEdge[],
    width = 960,
    height = 640,
): PositionedGraphNode[] {
    if (nodes.length === 0) return [];
    const cx = width / 2;
    const cy = height / 2;

    const degree = new Map<string, number>();
    for (const edge of edges) {
        degree.set(edge.sourceKey, (degree.get(edge.sourceKey) ?? 0) + 1);
        degree.set(edge.targetKey, (degree.get(edge.targetKey) ?? 0) + 1);
    }

    const grouped = new Map<ProjectGraphNode['type'], ProjectGraphNode[]>();
    for (const node of nodes) {
        const list = grouped.get(node.type) ?? [];
        list.push(node);
        grouped.set(node.type, list);
    }

    const positioned = new Map<string, PositionedGraphNode>();
    for (const [type, group] of grouped) {
        const sorted = [...group].sort(
            (a, b) => (degree.get(b.key) ?? 0) - (degree.get(a.key) ?? 0) || a.id.localeCompare(b.id),
        );
        if (type === 'project' && sorted.length === 1) {
            const hub = sorted[0]!;
            positioned.set(hub.key, { ...hub, x: cx, y: cy });
            continue;
        }
        const baseRadius = RING_RADIUS_BY_TYPE[type] ?? 280;
        const count = sorted.length;
        sorted.forEach((node, idx) => {
            const ringTier = Math.floor(idx / 24);
            const ringCount = Math.min(24, count - ringTier * 24);
            const localIdx = idx % 24;
            const angleOffset =
                type === 'note' ? 0.2 : type === 'task' ? 0.7 : type === 'document' ? 1.1 : 1.6;
            const angle = angleOffset + (localIdx / Math.max(1, ringCount)) * Math.PI * 2;
            const radius = baseRadius + ringTier * 68;
            positioned.set(node.key, {
                ...node,
                x: Number((cx + Math.cos(angle) * radius).toFixed(2)),
                y: Number((cy + Math.sin(angle) * radius * 0.78).toFixed(2)),
            });
        });
    }

    return nodes.map((node) => positioned.get(node.key) ?? { ...node, x: cx, y: cy });
}
