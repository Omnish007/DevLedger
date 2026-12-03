import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    AlertTriangle,
    ArrowUpRight,
    FileText,
    FolderKanban,
    ListTodo,
    Maximize2,
    NotebookPen,
    RefreshCw,
    Search,
    Users,
    ZoomIn,
    ZoomOut,
} from 'lucide-react';
import type { EntityType, ProjectGraphData, WorkspaceNavigationTarget } from '@shared/contracts';
import { layoutProjectKnowledgeGraph, type PositionedGraphNode } from '@domain/knowledge-graph-layout';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { targetFromRecord } from '@/lib/navigation';
import { cn, friendlyError } from '@/lib/utils';

const NODE_STYLE: Record<
    EntityType,
    { label: string; fill: string; stroke: string; text: string; radius: number }
> = {
    project: {
        label: 'Project',
        fill: '#2563eb',
        stroke: '#93c5fd',
        text: '#ffffff',
        radius: 22,
    },
    note: {
        label: 'Notes',
        fill: '#7c3aed',
        stroke: '#c4b5fd',
        text: '#ffffff',
        radius: 15,
    },
    task: {
        label: 'Tasks',
        fill: '#0d9488',
        stroke: '#5eead4',
        text: '#ffffff',
        radius: 14,
    },
    document: {
        label: 'Docs',
        fill: '#d97706',
        stroke: '#fcd34d',
        text: '#ffffff',
        radius: 14,
    },
    contact: {
        label: 'Contacts',
        fill: '#db2777',
        stroke: '#f9a8d4',
        text: '#ffffff',
        radius: 13,
    },
};

const ICON_BY_TYPE: Record<EntityType, typeof FolderKanban> = {
    project: FolderKanban,
    note: NotebookPen,
    task: ListTodo,
    document: FileText,
    contact: Users,
};

const ALL_TYPES: EntityType[] = ['project', 'note', 'task', 'document', 'contact'];

interface ProjectKnowledgeGraphProps {
    projectId: string;
    onNavigate: (target: WorkspaceNavigationTarget) => void;
}

/**
 * Interactive SVG knowledge graph for exploring project entities, hierarchy, dependencies, and mentions.
 */
export function ProjectKnowledgeGraph({ projectId, onNavigate }: ProjectKnowledgeGraphProps) {
    const [graph, setGraph] = useState<ProjectGraphData | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [selectedKey, setSelectedKey] = useState<string | null>(null);
    const [filterText, setFilterText] = useState('');
    const [visibleTypes, setVisibleTypes] = useState<Record<EntityType, boolean>>({
        project: true,
        note: true,
        task: true,
        document: true,
        contact: true,
    });
    const [zoom, setZoom] = useState(1);
    const [pan, setPan] = useState({ x: 0, y: 0 });
    const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

    const loadGraph = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const data = await window.devLedger.operations.getProjectGraph(projectId);
            setGraph(data);
            setSelectedKey(`project:${projectId}`);
        } catch (caught) {
            setError(friendlyError(caught, 'Project knowledge graph could not be loaded.'));
        } finally {
            setLoading(false);
        }
    }, [projectId]);

    useEffect(() => {
        void loadGraph();
    }, [loadGraph]);

    const filteredNodes = useMemo(() => {
        if (!graph) return [];
        const needle = filterText.trim().toLowerCase();
        return graph.nodes.filter((node) => {
            if (!visibleTypes[node.type]) return false;
            if (!needle) return true;
            return (
                node.title.toLowerCase().includes(needle) ||
                node.subtitle.toLowerCase().includes(needle) ||
                node.type.includes(needle)
            );
        });
    }, [graph, visibleTypes, filterText]);

    const visibleKeySet = useMemo(() => new Set(filteredNodes.map((n) => n.key)), [filteredNodes]);

    const filteredEdges = useMemo(() => {
        if (!graph) return [];
        return graph.edges.filter(
            (edge) => visibleKeySet.has(edge.sourceKey) && visibleKeySet.has(edge.targetKey),
        );
    }, [graph, visibleKeySet]);

    const positionedNodes = useMemo(
        () => layoutProjectKnowledgeGraph(filteredNodes, filteredEdges, 860, 520),
        [filteredNodes, filteredEdges],
    );

    const nodeByKey = useMemo(() => {
        const map = new Map<string, PositionedGraphNode>();
        for (const node of positionedNodes) map.set(node.key, node);
        return map;
    }, [positionedNodes]);

    const neighborSet = useMemo(() => {
        const set = new Set<string>();
        if (!selectedKey) return set;
        set.add(selectedKey);
        for (const edge of filteredEdges) {
            if (edge.sourceKey === selectedKey) set.add(edge.targetKey);
            if (edge.targetKey === selectedKey) set.add(edge.sourceKey);
        }
        return set;
    }, [filteredEdges, selectedKey]);

    const selectedNode = selectedKey ? (nodeByKey.get(selectedKey) ?? null) : null;
    const connectedEdges = useMemo(() => {
        if (!selectedNode) return [];
        return filteredEdges.filter(
            (edge) => edge.sourceKey === selectedNode.key || edge.targetKey === selectedNode.key,
        );
    }, [filteredEdges, selectedNode]);

    function toggleType(type: EntityType) {
        setVisibleTypes((current) => ({ ...current, [type]: !current[type] }));
    }

    function openSelectedNode(node: PositionedGraphNode) {
        if (node.type === 'document') {
            void window.devLedger.documents.open(node.id).catch((caught) => {
                setError(friendlyError(caught, 'Document could not be opened.'));
            });
            return;
        }
        onNavigate(targetFromRecord(node.type, node.id, node.projectId));
    }

    if (loading) {
        return (
            <div className="rounded-xl border border-border/80 bg-surface-subtle/30 py-14 text-center text-xs text-muted-foreground">
                Building project knowledge graph…
            </div>
        );
    }

    if (error) {
        return (
            <div className="space-y-3 rounded-xl border border-danger/35 bg-danger/10 p-4 text-xs text-danger">
                <p>{error}</p>
                <Button type="button" size="sm" variant="outline" onClick={() => void loadGraph()}>
                    <RefreshCw className="size-3.5" />
                    Retry
                </Button>
            </div>
        );
    }

    if (!graph || graph.nodes.length <= 1) {
        return (
            <div className="rounded-xl border border-dashed border-border/80 bg-surface-subtle/20 py-12 text-center text-xs text-muted-foreground">
                <p className="font-medium text-foreground">No connected records yet</p>
                <p className="mt-1">
                    Add notes, tasks, documents, or @mentions in this project to visualize its graph.
                </p>
            </div>
        );
    }

    return (
        <div className="space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="relative min-w-[180px] flex-1">
                    <Search className="pointer-events-none absolute left-2.5 top-2 size-3.5 text-muted-foreground" />
                    <Input
                        value={filterText}
                        onChange={(e) => setFilterText(e.target.value)}
                        placeholder="Filter graph nodes…"
                        className="h-7.5 pl-8 text-xs"
                        aria-label="Filter graph nodes"
                    />
                </div>
                <div className="flex flex-wrap items-center gap-1">
                    {ALL_TYPES.map((type) => {
                        const active = visibleTypes[type];
                        return (
                            <button
                                key={type}
                                type="button"
                                onClick={() => toggleType(type)}
                                aria-pressed={active}
                                className={cn(
                                    'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors',
                                    active
                                        ? 'border-border bg-card text-foreground'
                                        : 'border-border/50 bg-transparent text-muted-foreground opacity-55',
                                )}
                            >
                                <span
                                    className="size-2 rounded-full"
                                    style={{ backgroundColor: NODE_STYLE[type].fill }}
                                />
                                {NODE_STYLE[type].label}
                            </button>
                        );
                    })}
                </div>
                <div className="flex items-center gap-1">
                    <Button
                        type="button"
                        size="icon"
                        variant="outline"
                        className="size-7"
                        aria-label="Zoom out graph"
                        onClick={() => setZoom((z) => Math.max(0.45, Number((z - 0.15).toFixed(2))))}
                    >
                        <ZoomOut className="size-3.5" />
                    </Button>
                    <Button
                        type="button"
                        size="icon"
                        variant="outline"
                        className="size-7"
                        aria-label="Reset graph viewport"
                        onClick={() => {
                            setZoom(1);
                            setPan({ x: 0, y: 0 });
                        }}
                    >
                        <Maximize2 className="size-3.5" />
                    </Button>
                    <Button
                        type="button"
                        size="icon"
                        variant="outline"
                        className="size-7"
                        aria-label="Zoom in graph"
                        onClick={() => setZoom((z) => Math.min(2.4, Number((z + 0.15).toFixed(2))))}
                    >
                        <ZoomIn className="size-3.5" />
                    </Button>
                </div>
            </div>

            {graph.truncated && (
                <div className="flex items-center gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-700 dark:text-amber-300">
                    <AlertTriangle className="size-3.5 shrink-0" />
                    <span>
                        Showing {graph.nodes.length} most recent nodes of {graph.totalAvailableNodes} total
                        records in this project.
                    </span>
                </div>
            )}

            <div className="relative h-[360px] w-full overflow-hidden rounded-xl border border-border/80 bg-surface-subtle/35">
                <svg
                    viewBox="0 0 860 520"
                    className="h-full w-full cursor-grab touch-none active:cursor-grabbing"
                    role="img"
                    aria-label="Interactive project knowledge graph"
                    onPointerDown={(e) => {
                        if ((e.target as HTMLElement).closest('[data-graph-node="true"]')) return;
                        dragRef.current = {
                            startX: e.clientX,
                            startY: e.clientY,
                            origX: pan.x,
                            origY: pan.y,
                        };
                    }}
                    onPointerMove={(e) => {
                        if (!dragRef.current) return;
                        const dx = (e.clientX - dragRef.current.startX) / zoom;
                        const dy = (e.clientY - dragRef.current.startY) / zoom;
                        setPan({ x: dragRef.current.origX + dx, y: dragRef.current.origY + dy });
                    }}
                    onPointerUp={() => {
                        dragRef.current = null;
                    }}
                    onPointerLeave={() => {
                        dragRef.current = null;
                    }}
                >
                    <g
                        transform={`translate(${430 + pan.x}, ${260 + pan.y}) scale(${zoom}) translate(-430, -260)`}
                    >
                        {filteredEdges.map((edge) => {
                            const source = nodeByKey.get(edge.sourceKey);
                            const target = nodeByKey.get(edge.targetKey);
                            if (!source || !target) return null;
                            const highlighted =
                                !selectedKey ||
                                edge.sourceKey === selectedKey ||
                                edge.targetKey === selectedKey;
                            const strokeColor =
                                edge.kind === 'blocker'
                                    ? '#ef4444'
                                    : edge.kind === 'dependency'
                                      ? '#f59e0b'
                                      : edge.kind === 'mention'
                                        ? '#8b5cf6'
                                        : edge.kind === 'link'
                                          ? '#10b981'
                                          : 'currentColor';
                            return (
                                <line
                                    key={edge.id}
                                    x1={source.x}
                                    y1={source.y}
                                    x2={target.x}
                                    y2={target.y}
                                    stroke={strokeColor}
                                    strokeWidth={edge.kind === 'hierarchy' ? 1.15 : 1.75}
                                    strokeDasharray={
                                        edge.kind === 'dependency' || edge.kind === 'blocker'
                                            ? '4 3'
                                            : undefined
                                    }
                                    strokeOpacity={
                                        highlighted ? (edge.kind === 'hierarchy' ? 0.28 : 0.78) : 0.08
                                    }
                                />
                            );
                        })}

                        {positionedNodes.map((node) => {
                            const style = NODE_STYLE[node.type];
                            const isSelected = node.key === selectedKey;
                            const isNeighbor = !selectedKey || neighborSet.has(node.key);
                            const shortTitle =
                                node.title.length > 18 ? `${node.title.slice(0, 17)}…` : node.title;
                            return (
                                <g
                                    key={node.key}
                                    data-graph-node="true"
                                    transform={`translate(${node.x}, ${node.y})`}
                                    onClick={() => setSelectedKey(node.key)}
                                    onDoubleClick={() => openSelectedNode(node)}
                                    style={{ cursor: 'pointer', opacity: isNeighbor ? 1 : 0.22 }}
                                >
                                    <circle
                                        r={style.radius + (isSelected ? 4 : 0)}
                                        fill={style.fill}
                                        stroke={isSelected ? '#ffffff' : style.stroke}
                                        strokeWidth={isSelected ? 3 : 1.5}
                                    />
                                    <text
                                        y={style.radius + 14}
                                        textAnchor="middle"
                                        fontSize="10.5"
                                        fontWeight={isSelected ? '700' : '500'}
                                        fill="currentColor"
                                    >
                                        {shortTitle}
                                    </text>
                                </g>
                            );
                        })}
                    </g>
                </svg>
            </div>

            {selectedNode ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/80 bg-card px-3.5 py-2.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                        {(() => {
                            const Icon = ICON_BY_TYPE[selectedNode.type];
                            return <Icon className="size-4 shrink-0 text-muted-foreground" />;
                        })()}
                        <div className="min-w-0">
                            <div className="flex items-center gap-2">
                                <p className="truncate font-semibold text-foreground">{selectedNode.title}</p>
                                <Badge variant="outline" className="text-[10px] capitalize">
                                    {selectedNode.type}
                                </Badge>
                            </div>
                            <p className="truncate text-[11px] text-muted-foreground">
                                {selectedNode.subtitle} · {connectedEdges.length} connection
                                {connectedEdges.length === 1 ? '' : 's'}
                            </p>
                        </div>
                    </div>
                    {selectedNode.type !== 'project' && (
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7.5 gap-1 text-xs"
                            onClick={() => openSelectedNode(selectedNode)}
                        >
                            Open {selectedNode.type}
                            <ArrowUpRight className="size-3.5" />
                        </Button>
                    )}
                </div>
            ) : (
                <p className="text-[11px] text-muted-foreground">
                    Click any node to highlight its connections, or double-click to open it.
                </p>
            )}
        </div>
    );
}
