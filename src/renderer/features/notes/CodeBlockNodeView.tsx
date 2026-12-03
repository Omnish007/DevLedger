import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Code2, Columns2, Copy, Eye } from 'lucide-react';
import { NodeViewContent, NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { MermaidDiagramView } from './MermaidDiagramView';
import {
    AUTO_LANGUAGE_VALUE,
    PLAIN_LANGUAGE_VALUE,
    SUPPORTED_CODE_LANGUAGES,
    normalizeCodeLanguage,
} from './code-block-extension';

type MermaidMode = 'preview' | 'split' | 'source';

/**
 * Interactive TipTap NodeView for fenced code blocks (line numbers, language switcher, copy, Mermaid preview).
 */
export function CodeBlockNodeView({ node, selected, updateAttributes }: ReactNodeViewProps) {
    const normalizedLanguage = normalizeCodeLanguage(node.attrs['language']);
    const selectValue = normalizedLanguage ?? AUTO_LANGUAGE_VALUE;
    const isMermaid = normalizedLanguage === 'mermaid';
    const isPlain = normalizedLanguage === PLAIN_LANGUAGE_VALUE;
    const codeText = node.textContent;

    const [mermaidMode, setMermaidMode] = useState<MermaidMode>(() =>
        isMermaid && codeText.trim().length > 0 ? 'preview' : 'split',
    );
    const [copied, setCopied] = useState(false);
    const copyTimerRef = useRef<number | null>(null);

    useEffect(() => {
        return () => {
            if (copyTimerRef.current !== null) {
                window.clearTimeout(copyTimerRef.current);
            }
        };
    }, []);

    const lineNumbers = useMemo(() => {
        const lineCount = Math.max(1, codeText.split('\n').length);
        return Array.from({ length: lineCount }, (_, index) => index + 1);
    }, [codeText]);

    function handleLanguageChange(nextValue: string) {
        const nextLanguage = nextValue === AUTO_LANGUAGE_VALUE ? null : nextValue;
        updateAttributes({ language: nextLanguage });
        if (nextLanguage === 'mermaid') {
            setMermaidMode(codeText.trim() ? 'preview' : 'split');
        }
    }

    async function handleCopy() {
        try {
            await navigator.clipboard.writeText(codeText);
            setCopied(true);
            if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
            copyTimerRef.current = window.setTimeout(() => setCopied(false), 1800);
        } catch {
            // Clipboard permission denial fails silently inside code utility bar
        }
    }

    const showSource = !isMermaid || mermaidMode === 'source' || mermaidMode === 'split';
    const showPreview = isMermaid && (mermaidMode === 'preview' || mermaidMode === 'split');

    return (
        <NodeViewWrapper
            className={cn(
                'note-code-block group my-3 overflow-hidden rounded-xl border border-border/80 bg-surface-subtle/50 transition-shadow',
                selected && 'ring-2 ring-ring/45',
            )}
            data-language={normalizedLanguage ?? 'auto'}
        >
            <div
                contentEditable={false}
                className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-surface-subtle/80 px-3 py-1.5 select-none"
            >
                <div className="flex items-center gap-2">
                    <Select value={selectValue} onValueChange={handleLanguageChange}>
                        <SelectTrigger
                            size="sm"
                            aria-label="Code block language"
                            className="h-7 min-w-[144px] border-border/70 bg-background/70 px-2 text-xs font-medium"
                        >
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {SUPPORTED_CODE_LANGUAGES.map((lang) => (
                                <SelectItem key={lang.value} value={lang.value}>
                                    {lang.label}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                    {isPlain && <span className="text-[11px] text-muted-foreground">No highlighting</span>}
                </div>

                <div className="flex items-center gap-1">
                    {isMermaid && (
                        <div className="mr-1 inline-flex items-center rounded-lg border border-border/70 bg-background/60 p-0.5">
                            <button
                                type="button"
                                onClick={() => setMermaidMode('preview')}
                                aria-pressed={mermaidMode === 'preview'}
                                className={cn(
                                    'inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                    mermaidMode === 'preview'
                                        ? 'bg-primary text-primary-foreground'
                                        : 'text-muted-foreground hover:text-foreground',
                                )}
                            >
                                <Eye className="size-3" />
                                Preview
                            </button>
                            <button
                                type="button"
                                onClick={() => setMermaidMode('split')}
                                aria-pressed={mermaidMode === 'split'}
                                className={cn(
                                    'inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                    mermaidMode === 'split'
                                        ? 'bg-primary text-primary-foreground'
                                        : 'text-muted-foreground hover:text-foreground',
                                )}
                            >
                                <Columns2 className="size-3" />
                                Split
                            </button>
                            <button
                                type="button"
                                onClick={() => setMermaidMode('source')}
                                aria-pressed={mermaidMode === 'source'}
                                className={cn(
                                    'inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                    mermaidMode === 'source'
                                        ? 'bg-primary text-primary-foreground'
                                        : 'text-muted-foreground hover:text-foreground',
                                )}
                            >
                                <Code2 className="size-3" />
                                Source
                            </button>
                        </div>
                    )}
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => void handleCopy()}
                        className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                        aria-label="Copy code block"
                    >
                        {copied ? (
                            <>
                                <Check className="size-3 text-success" />
                                <span>Copied</span>
                            </>
                        ) : (
                            <>
                                <Copy className="size-3" />
                                <span>Copy</span>
                            </>
                        )}
                    </Button>
                </div>
            </div>

            {showPreview && <MermaidDiagramView code={codeText} />}

            <div
                className={cn(
                    'flex min-w-0 font-mono text-[12.5px] leading-[1.6]',
                    isMermaid && mermaidMode === 'split' && 'border-t border-border/70',
                    !showSource && 'sr-only h-0 overflow-hidden',
                )}
            >
                <div
                    contentEditable={false}
                    aria-hidden="true"
                    className="note-code-gutter shrink-0 select-none border-r border-border/50 bg-surface-subtle/60 px-2.5 py-3 text-right text-[11.5px] leading-[1.6] text-muted-foreground/65"
                >
                    {lineNumbers.map((lineNumber) => (
                        <div key={lineNumber}>{lineNumber}</div>
                    ))}
                </div>
                <pre className="note-code-pre m-0 min-w-0 flex-1 overflow-x-auto bg-transparent px-3.5 py-3 leading-[1.6]">
                    <NodeViewContent<'code'>
                        as="code"
                        className={cn(
                            'hljs block min-w-max font-mono text-[12.5px] leading-[1.6]',
                            normalizedLanguage && !isPlain ? `language-${normalizedLanguage}` : '',
                        )}
                    />
                </pre>
            </div>
        </NodeViewWrapper>
    );
}
