import { Sparkles } from 'lucide-react';
import type { AiSummary, SearchResult } from '@shared/contracts';

interface SearchAiAnswerCardProps {
    aiSummary: AiSummary;
    onOpenResult: (result: SearchResult) => void;
}

export function SearchAiAnswerCard({ aiSummary, onOpenResult }: SearchAiAnswerCardProps) {
    return (
        <section className="settings-group p-4">
            <div className="mb-2 flex items-center gap-2 text-[11px] text-muted-foreground">
                <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
                <h2 className="font-medium text-foreground">AI answer</h2>
                <span aria-hidden="true" className="opacity-40">
                    ·
                </span>
                <span className="font-mono">{aiSummary.model}</span>
                {aiSummary.cached && (
                    <>
                        <span aria-hidden="true" className="opacity-40">
                            ·
                        </span>
                        <span>Cached</span>
                    </>
                )}
            </div>
            <p className="whitespace-pre-wrap text-[13.5px] leading-relaxed text-foreground">
                {aiSummary.summary}
            </p>
            <div className="mt-3 flex flex-wrap gap-1.5 border-t border-border/65 pt-2.5">
                {aiSummary.citations.map((source, index) => (
                    <button
                        key={`${source.type}:${source.id}`}
                        type="button"
                        onClick={() => onOpenResult(source)}
                        className="inline-flex min-h-7 items-center gap-1.5 rounded-md border border-border/75 bg-surface-subtle/40 px-2.5 py-1 text-xs font-medium transition-colors hover:border-border hover:bg-surface-hover"
                    >
                        <span className="font-mono text-[11px] text-primary">[{index + 1}]</span>
                        <span className="truncate">{source.title}</span>
                    </button>
                ))}
            </div>
        </section>
    );
}
