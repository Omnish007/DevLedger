import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, RefreshCw, Trash2 } from 'lucide-react';
import type { OllamaStatus, SemanticIndexReport, SemanticVectorStats } from '@shared/contracts';
import { useConfirm } from '@/components/shared/confirm-context';
import { AiSettingsSkeleton } from '@/components/shared/PageSkeletons';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn, friendlyError } from '@/lib/utils';

const EMBED_MODEL_RE = /(embed|minilm|bge[-_:]|e5[-_:]|embeddinggemma|mxbai)/i;

function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function modelIsInstalled(model: string, installed: readonly string[]): boolean {
    const trimmed = model.trim();
    if (!trimmed) return false;
    if (installed.includes(trimmed)) return true;
    const withoutLatest = trimmed.endsWith(':latest') ? trimmed.slice(0, -7) : trimmed;
    return installed.includes(withoutLatest) || installed.includes(`${withoutLatest}:latest`);
}

interface ModelRowProps {
    title: string;
    description: string;
    ariaLabel: string;
    value: string;
    suggestions: string[];
    installedAvailable: boolean;
    isInstalled: boolean;
    saving: boolean;
    onChange: (next: string) => void;
    onSave: () => void;
}

function ModelSettingRow({
    title,
    description,
    ariaLabel,
    value,
    suggestions,
    installedAvailable,
    isInstalled,
    saving,
    onChange,
    onSave,
}: ModelRowProps) {
    return (
        <div className="settings-row flex-col items-stretch sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex items-center gap-2">
                    <p className="settings-row-title">{title}</p>
                    {installedAvailable && value.trim() && (
                        <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                            <span
                                aria-hidden="true"
                                className={cn(
                                    'size-1.5 rounded-full',
                                    isInstalled ? 'bg-success' : 'bg-warning',
                                )}
                            />
                            {isInstalled ? 'Installed' : 'Not pulled'}
                        </span>
                    )}
                </div>
                <p className="settings-row-desc">{description}</p>
                {suggestions.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1 pt-1.5">
                        {suggestions.slice(0, 6).map((name) => (
                            <button
                                key={name}
                                type="button"
                                onClick={() => onChange(name)}
                                className={cn(
                                    'rounded border px-1.5 py-0.5 font-mono text-[10.5px] transition-colors',
                                    value === name
                                        ? 'border-primary/40 bg-primary/8 font-medium text-primary'
                                        : 'border-border/75 bg-surface-subtle/60 text-muted-foreground hover:text-foreground',
                                )}
                            >
                                {name}
                            </button>
                        ))}
                    </div>
                )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
                <Input
                    aria-label={ariaLabel}
                    value={value}
                    onChange={(e) => onChange(e.target.value)}
                    maxLength={128}
                    className="h-8 w-full font-mono text-xs sm:w-52"
                />
                <Button
                    size="sm"
                    variant="outline"
                    className="h-8 px-3 text-xs"
                    disabled={saving || !value.trim()}
                    onClick={onSave}
                >
                    Save
                </Button>
            </div>
        </div>
    );
}

interface SettingsAiTabProps {
    settings: Record<string, unknown>;
    ollamaStatus: OllamaStatus | null;
    saving: boolean;
    onOllamaStatusChange: (status: OllamaStatus) => void;
    onCheckOllama: () => Promise<OllamaStatus>;
    onIndexSemantic: () => Promise<SemanticIndexReport>;
    onSyncSemantic: () => Promise<{ syncedSources: number; syncedChunks: number }>;
    onGetSemanticStats: () => Promise<SemanticVectorStats>;
    onClearSemanticIndex: () => Promise<{ deletedChunks: number }>;
    onClearSummaryCache: () => Promise<{ deletedSummaries: number }>;
    onUpdateSetting: (key: string, value: unknown) => Promise<void>;
    onSavingChange: (saving: boolean) => void;
    onMessage: (message: string) => void;
    onError: (message: string) => void;
}

/**
 * Low-cognitive-load macOS/Linear-style settings panel for optional offline Ollama inference.
 * Designed around grouped hairline rows, one status dot, tabular metrics, and progressive disclosure.
 */
export function SettingsAiTab({
    settings,
    ollamaStatus,
    saving,
    onOllamaStatusChange,
    onCheckOllama,
    onIndexSemantic,
    onSyncSemantic,
    onGetSemanticStats,
    onClearSemanticIndex,
    onClearSummaryCache,
    onUpdateSetting,
    onSavingChange,
    onMessage,
    onError,
}: SettingsAiTabProps) {
    const confirm = useConfirm();
    const [chatModel, setChatModel] = useState(
        typeof settings['ai.chatModel'] === 'string' ? settings['ai.chatModel'] : 'qwen3.5:2b-q4_K_M',
    );
    const [embeddingModel, setEmbeddingModel] = useState(
        typeof settings['ai.embeddingModel'] === 'string'
            ? settings['ai.embeddingModel']
            : 'nomic-embed-text:latest',
    );
    const [vectorStats, setVectorStats] = useState<SemanticVectorStats | null>(null);
    const [statsLoaded, setStatsLoaded] = useState(false);
    const [showTechnical, setShowTechnical] = useState(false);

    const refreshStats = useCallback(async () => {
        try {
            const stats = await onGetSemanticStats();
            setVectorStats(stats);
        } catch {
            /* keep prior stats */
        } finally {
            setStatsLoaded(true);
        }
    }, [onGetSemanticStats]);

    useEffect(() => {
        void refreshStats();
    }, [refreshStats]);

    if (!statsLoaded && !ollamaStatus) return <AiSettingsSkeleton />;

    const installedModels = ollamaStatus?.available ? ollamaStatus.models : [];
    const chatSuggestions = installedModels.filter((m) => !EMBED_MODEL_RE.test(m));
    const embeddingSuggestions = installedModels.filter((m) => EMBED_MODEL_RE.test(m));
    const hasVectors = Boolean(vectorStats && vectorStats.chunks > 0);
    const modelMismatch = Boolean(
        hasVectors &&
        vectorStats?.activeModel &&
        embeddingModel.trim() &&
        vectorStats.activeModel !== embeddingModel.trim(),
    );

    async function handleDeleteVectors() {
        const confirmed = await confirm({
            title: 'Delete all semantic vectors?',
            description: `Removes ${vectorStats?.chunks ?? 0} vector chunks from SQLite. Keyword (FTS5) search stays intact and you can rebuild anytime.`,
            confirmLabel: 'Delete vectors',
            destructive: true,
            tone: 'danger',
        });
        if (!confirmed) return;
        onSavingChange(true);
        onError('');
        try {
            const res = await onClearSemanticIndex();
            await refreshStats();
            onMessage(`Deleted ${res.deletedChunks} vector chunks.`);
        } catch (e) {
            onError(friendlyError(e, 'Could not delete semantic vectors.'));
        } finally {
            onSavingChange(false);
        }
    }

    async function handleClearCache() {
        onSavingChange(true);
        onError('');
        try {
            const res = await onClearSummaryCache();
            await refreshStats();
            onMessage(`Cleared ${res.deletedSummaries} cached AI summaries.`);
        } catch (e) {
            onError(friendlyError(e, 'Could not clear AI summary cache.'));
        } finally {
            onSavingChange(false);
        }
    }

    const connected = Boolean(ollamaStatus?.available);
    const statusText = !ollamaStatus
        ? 'Checking local service…'
        : connected
          ? `Connected · ${ollamaStatus.models.length} ${ollamaStatus.models.length === 1 ? 'model' : 'models'}`
          : 'Not running';

    return (
        <div className="space-y-6">
            {/* 1. Connection */}
            <section>
                <p className="settings-group-label">Connection</p>
                <div className="settings-group">
                    <div className="settings-row">
                        <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-2">
                                <p className="settings-row-title">Ollama (optional offline engine)</p>
                                <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                                    <span
                                        aria-hidden="true"
                                        className={cn(
                                            'size-1.5 rounded-full',
                                            connected
                                                ? 'bg-success'
                                                : ollamaStatus
                                                  ? 'bg-warning'
                                                  : 'bg-muted-foreground/40',
                                        )}
                                    />
                                    {statusText}
                                </span>
                            </div>
                            <p className="settings-row-desc">
                                Only needed if you work air-gapped. With MCP enabled, your existing LLM
                                handles reasoning directly.
                            </p>
                        </div>
                        <Button
                            size="sm"
                            variant="outline"
                            className="h-8 px-3 text-xs"
                            disabled={saving}
                            onClick={() =>
                                void onCheckOllama()
                                    .then(onOllamaStatusChange)
                                    .catch((e) =>
                                        onOllamaStatusChange({
                                            available: false,
                                            baseUrl: 'http://127.0.0.1:11434',
                                            models: [],
                                            error: friendlyError(e, 'Ollama unavailable.'),
                                        }),
                                    )
                            }
                        >
                            Recheck
                        </Button>
                    </div>
                </div>
            </section>

            {/* 2. Models */}
            <section>
                <p className="settings-group-label">Models</p>
                <div className="settings-group">
                    <ModelSettingRow
                        title="Summary model"
                        description="Writes cited answers during offline search."
                        ariaLabel="Text generation model"
                        value={chatModel}
                        suggestions={chatSuggestions}
                        installedAvailable={connected}
                        isInstalled={modelIsInstalled(chatModel, installedModels)}
                        saving={saving}
                        onChange={setChatModel}
                        onSave={() => void onUpdateSetting('ai.chatModel', chatModel.trim())}
                    />
                    <ModelSettingRow
                        title="Embedding model"
                        description="Generates local vectors for unlocked notes and documents."
                        ariaLabel="Embedding model"
                        value={embeddingModel}
                        suggestions={embeddingSuggestions}
                        installedAvailable={connected}
                        isInstalled={modelIsInstalled(embeddingModel, installedModels)}
                        saving={saving}
                        onChange={setEmbeddingModel}
                        onSave={() => void onUpdateSetting('ai.embeddingModel', embeddingModel.trim())}
                    />
                </div>
            </section>

            {/* 3. Vector Index — calm tabular readout + single primary action */}
            <section>
                <p className="settings-group-label">Search index</p>
                <div className="settings-group">
                    <div className="grid grid-cols-2 divide-x divide-border/70 border-b border-border/70 sm:grid-cols-4">
                        {[
                            {
                                label: 'Records',
                                value: vectorStats
                                    ? `${vectorStats.sources} / ${vectorStats.eligibleSources}`
                                    : '—',
                            },
                            { label: 'Chunks', value: vectorStats ? String(vectorStats.chunks) : '—' },
                            {
                                label: 'Storage',
                                value: vectorStats ? formatBytes(vectorStats.storageBytes) : '—',
                            },
                            {
                                label: 'Cached',
                                value: vectorStats ? String(vectorStats.cachedSummaries) : '—',
                            },
                        ].map((stat) => (
                            <div key={stat.label} className="px-4 py-3">
                                <p className="text-[11px] text-muted-foreground">{stat.label}</p>
                                <p className="mt-0.5 text-[15px] font-semibold tracking-[-0.015em] text-foreground tabular-nums">
                                    {stat.value}
                                </p>
                            </div>
                        ))}
                    </div>

                    <div className="settings-row">
                        <div className="min-w-0 flex-1 space-y-0.5">
                            <p className="settings-row-title">Semantic vectors</p>
                            <p className="settings-row-desc">
                                {modelMismatch
                                    ? 'Embedding model changed — rebuild to keep recall accurate.'
                                    : vectorStats && vectorStats.pendingSources > 0
                                      ? `${vectorStats.pendingSources} updated records waiting to sync.`
                                      : hasVectors
                                        ? 'Up to date. Vault-locked notes are always excluded.'
                                        : 'Keyword search (FTS5) already works with zero vectors built.'}
                            </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            {hasVectors && vectorStats && vectorStats.pendingSources > 0 && (
                                <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-8 text-xs"
                                    disabled={saving || !connected}
                                    onClick={() => {
                                        onSavingChange(true);
                                        onError('');
                                        void onSyncSemantic()
                                            .then(async (r) => {
                                                await refreshStats();
                                                onMessage(
                                                    `Synced ${r.syncedSources} updated records (${r.syncedChunks} chunks).`,
                                                );
                                            })
                                            .catch((e) => onError(friendlyError(e, 'Vector sync failed.')))
                                            .finally(() => onSavingChange(false));
                                    }}
                                >
                                    Sync pending
                                </Button>
                            )}
                            <Button
                                size="sm"
                                className="h-8 gap-1.5 text-xs"
                                disabled={saving || !connected}
                                onClick={() => {
                                    onSavingChange(true);
                                    onError('');
                                    void onIndexSemantic()
                                        .then(async (r) => {
                                            await refreshStats();
                                            onMessage(`Indexed ${r.sources} records (${r.chunks} chunks).`);
                                        })
                                        .catch((e) => onError(friendlyError(e, 'Indexing failed.')))
                                        .finally(() => onSavingChange(false));
                                }}
                            >
                                <RefreshCw className="size-3.5" aria-hidden="true" />
                                {hasVectors ? 'Rebuild' : 'Build index'}
                            </Button>
                        </div>
                    </div>

                    <div className="settings-row">
                        <div className="space-y-0.5">
                            <p className="settings-row-title">Maintenance</p>
                            <p className="settings-row-desc">
                                Clear cached answers or remove stored vectors.
                            </p>
                        </div>
                        <div className="flex items-center gap-2">
                            <Button
                                size="sm"
                                variant="ghost"
                                className="h-8 text-xs text-muted-foreground hover:text-foreground"
                                disabled={saving || !vectorStats || vectorStats.cachedSummaries === 0}
                                onClick={() => void handleClearCache()}
                            >
                                Clear cache
                            </Button>
                            <Button
                                size="sm"
                                variant="ghost"
                                className="h-8 gap-1.5 text-xs text-danger-foreground hover:bg-danger-subtle"
                                disabled={saving || !hasVectors}
                                onClick={() => void handleDeleteVectors()}
                            >
                                <Trash2 className="size-3.5" aria-hidden="true" />
                                Delete vectors
                            </Button>
                        </div>
                    </div>
                </div>
            </section>

            {/* 4. Progressive Disclosure — technical details tucked neatly out of the scan path */}
            <div className="settings-group">
                <button
                    type="button"
                    onClick={() => setShowTechnical((v) => !v)}
                    className="flex w-full items-center justify-between px-4 py-2.5 text-left text-xs text-muted-foreground transition-colors hover:bg-surface-hover/50 hover:text-foreground"
                >
                    <span className="inline-flex items-center gap-1.5 font-medium">
                        {showTechnical ? (
                            <ChevronDown className="size-3.5" />
                        ) : (
                            <ChevronRight className="size-3.5" />
                        )}
                        Technical details
                    </span>
                    <span className="font-mono text-[11px] opacity-75">127.0.0.1:11434</span>
                </button>
                {showTechnical && (
                    <div className="grid gap-3 border-t border-border/70 px-4 py-3 text-xs sm:grid-cols-2">
                        <div>
                            <p className="text-[11px] text-muted-foreground">Active embedding model</p>
                            <p className="font-mono text-foreground">{vectorStats?.activeModel ?? 'None'}</p>
                        </div>
                        <div>
                            <p className="text-[11px] text-muted-foreground">Storage encoding</p>
                            <p className="font-mono text-foreground">
                                {vectorStats?.binaryQuantized ? 'Int8 SQ8 quantized' : 'Float32'}
                            </p>
                        </div>
                        <div>
                            <p className="text-[11px] text-muted-foreground">Retrieval pipeline</p>
                            <p className="font-mono text-foreground">
                                Convex Fusion · 8,192 ctx · 1,500 chars
                            </p>
                        </div>
                        <div>
                            <p className="text-[11px] text-muted-foreground">Last built</p>
                            <p className="font-mono text-foreground">
                                {vectorStats?.indexedAt
                                    ? new Date(vectorStats.indexedAt).toLocaleString()
                                    : 'Never'}
                            </p>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
