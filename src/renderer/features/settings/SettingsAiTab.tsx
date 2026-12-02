import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Trash2 } from 'lucide-react';
import type { OllamaStatus, SemanticIndexReport, SemanticVectorStats } from '@shared/contracts';
import { useConfirm } from '@/components/shared/confirm-context';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { friendlyError } from '@/lib/utils';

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

interface OllamaModelSelectorCardProps {
    title: string;
    description: string;
    inputAriaLabel: string;
    value: string;
    buttonLabel: string;
    suggestions: string[];
    installedAvailable: boolean;
    isInstalled: boolean;
    saving: boolean;
    onValueChange: (next: string) => void;
    onSave: () => void;
}

function OllamaModelSelectorCard({
    title,
    description,
    inputAriaLabel,
    value,
    buttonLabel,
    suggestions,
    installedAvailable,
    isInstalled,
    saving,
    onValueChange,
    onSave,
}: OllamaModelSelectorCardProps) {
    return (
        <section className="workspace-surface flex flex-col justify-between space-y-4 p-5">
            <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold">{title}</h3>
                    {installedAvailable && value.trim() && (
                        <Badge variant={isInstalled ? 'success' : 'warning'}>
                            {isInstalled ? 'Installed' : 'Not pulled'}
                        </Badge>
                    )}
                </div>
                <p className="text-muted-foreground">{description}</p>
            </div>
            <div className="space-y-3">
                <div className="flex gap-2">
                    <Input
                        aria-label={inputAriaLabel}
                        value={value}
                        onChange={(e) => onValueChange(e.target.value)}
                        maxLength={128}
                        className="font-mono"
                    />
                    <Button size="sm" variant="outline" disabled={saving || !value.trim()} onClick={onSave}>
                        {buttonLabel}
                    </Button>
                </div>
                {suggestions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                        {suggestions.map((modelName) => (
                            <button
                                key={modelName}
                                type="button"
                                onClick={() => onValueChange(modelName)}
                                className={`inline-flex min-h-7 items-center rounded-md border px-2 py-0.5 font-mono text-[11px] transition-colors ${value === modelName ? 'border-primary/30 bg-primary/10 text-primary font-semibold' : 'border-border bg-surface-subtle/50 text-foreground hover:bg-surface-hover'}`}
                            >
                                {modelName}
                            </button>
                        ))}
                    </div>
                )}
            </div>
        </section>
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

    const refreshStats = useCallback(async () => {
        try {
            const stats = await onGetSemanticStats();
            setVectorStats(stats);
        } catch {
            /* keep prior stats */
        }
    }, [onGetSemanticStats]);

    useEffect(() => {
        void refreshStats();
    }, [refreshStats]);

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
            description: `This removes ${vectorStats?.chunks ?? 0} embedded vector chunks from the local database. Keyword (FTS5) search stays intact, and you can rebuild vectors anytime.`,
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

    return (
        <div className="space-y-5 text-xs">
            <section className="workspace-surface flex flex-wrap items-center justify-between gap-3 p-5">
                <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-sm font-semibold">Local AI (Ollama)</h2>
                        <Badge variant="outline" className="font-mono text-[10px]">
                            127.0.0.1
                        </Badge>
                        {ollamaStatus && (
                            <Badge variant={ollamaStatus.available ? 'success' : 'warning'}>
                                {ollamaStatus.available ? 'Connected' : 'Unavailable'}
                            </Badge>
                        )}
                        {ollamaStatus?.available && (
                            <Badge variant="secondary">{ollamaStatus.models.length} models installed</Badge>
                        )}
                    </div>
                    <p className="text-muted-foreground">
                        {ollamaStatus && !ollamaStatus.available
                            ? ollamaStatus.error || 'Start Ollama locally to enable AI summaries.'
                            : 'Optional local inference for semantic ranking and workspace summaries.'}
                    </p>
                </div>
                <Button
                    size="sm"
                    variant="outline"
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
                    Check Ollama
                </Button>
            </section>

            <div className="grid gap-5 lg:grid-cols-2">
                <OllamaModelSelectorCard
                    title="Answer synthesis model"
                    description="Generates concise cited summaries for workspace search queries."
                    inputAriaLabel="Text generation model"
                    value={chatModel}
                    buttonLabel="Save chat model"
                    suggestions={chatSuggestions}
                    installedAvailable={Boolean(ollamaStatus?.available)}
                    isInstalled={modelIsInstalled(chatModel, installedModels)}
                    saving={saving}
                    onValueChange={setChatModel}
                    onSave={() => void onUpdateSetting('ai.chatModel', chatModel.trim())}
                />

                <OllamaModelSelectorCard
                    title="Semantic embedding model"
                    description="Indexes unlocked workspace notes, tasks, and documents locally."
                    inputAriaLabel="Embedding model"
                    value={embeddingModel}
                    buttonLabel="Save embedding"
                    suggestions={embeddingSuggestions}
                    installedAvailable={Boolean(ollamaStatus?.available)}
                    isInstalled={modelIsInstalled(embeddingModel, installedModels)}
                    saving={saving}
                    onValueChange={setEmbeddingModel}
                    onSave={() => void onUpdateSetting('ai.embeddingModel', embeddingModel.trim())}
                />
            </div>

            <section className="workspace-surface space-y-4 p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-semibold">Semantic vector index</h3>
                            <Badge variant={hasVectors ? 'success' : 'secondary'}>
                                {hasVectors ? 'Active' : 'Not built'}
                            </Badge>
                            {vectorStats?.binaryQuantized && (
                                <Badge variant="outline" className="font-mono text-[10px]">
                                    Int8 SQ8
                                </Badge>
                            )}
                            {hasVectors && vectorStats && vectorStats.pendingSources > 0 && (
                                <Badge variant="warning">{vectorStats.pendingSources} pending</Badge>
                            )}
                            {modelMismatch && (
                                <Badge variant="warning">Model changed — reindex recommended</Badge>
                            )}
                        </div>
                        <p className="text-muted-foreground">
                            {hasVectors && vectorStats
                                ? `Model: ${vectorStats.activeModel ?? 'unknown'} · ${vectorStats.sources}/${vectorStats.eligibleSources} records · ${vectorStats.chunks} chunks · ${formatBytes(vectorStats.storageBytes)}${vectorStats.indexedAt ? ` · Built ${new Date(vectorStats.indexedAt).toLocaleString()}` : ''}`
                                : ollamaStatus?.available && ollamaStatus.models.length === 0
                                  ? 'Pull an Ollama embedding model locally, then build the vector index.'
                                  : `No vectors stored yet (${vectorStats?.eligibleSources ?? 0} eligible unlocked records ready).`}
                        </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <Button
                            size="sm"
                            disabled={saving || !ollamaStatus?.available}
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
                            <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />
                            {hasVectors ? 'Reindex vectors' : 'Build index'}
                        </Button>
                        {hasVectors && (
                            <Button
                                size="sm"
                                variant="outline"
                                disabled={
                                    saving ||
                                    !ollamaStatus?.available ||
                                    !vectorStats ||
                                    vectorStats.pendingSources === 0
                                }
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
                                Sync missing
                            </Button>
                        )}
                        <Button
                            size="sm"
                            variant="outline"
                            disabled={saving || !hasVectors}
                            className="text-danger-foreground hover:bg-danger-subtle"
                            onClick={() => void handleDeleteVectors()}
                        >
                            <Trash2 className="mr-1.5 size-3.5" aria-hidden="true" />
                            Delete vectors
                        </Button>
                    </div>
                </div>
            </section>

            <section className="workspace-surface flex flex-wrap items-center justify-between gap-3 p-5">
                <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold">AI summary cache & retrieval pipeline</h3>
                        <Badge variant="outline" className="font-mono text-[10px]">
                            Convex Fusion · 8,192 ctx · 1,500 chars
                        </Badge>
                        {vectorStats && (
                            <Badge variant="secondary">{vectorStats.cachedSummaries} cached answers</Badge>
                        )}
                    </div>
                    <p className="text-muted-foreground">
                        Cached answers speed up repeated queries. Clear the cache after switching chat models
                        to regenerate fresh summaries.
                    </p>
                </div>
                <Button
                    size="sm"
                    variant="outline"
                    disabled={saving || !vectorStats || vectorStats.cachedSummaries === 0}
                    onClick={() => void handleClearCache()}
                >
                    Clear summary cache
                </Button>
            </section>
        </div>
    );
}
