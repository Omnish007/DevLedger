import { useEffect, useId, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { formatMermaidRenderError, sanitizeMermaidSvg, validateMermaidSource } from './mermaid-sanitizer';

type MermaidApi = typeof import('mermaid').default;

let mermaidPromise: Promise<MermaidApi> | null = null;
let lastInitializedTheme: 'dark' | 'default' | null = null;

async function getMermaid(isDark: boolean): Promise<MermaidApi> {
    if (!mermaidPromise) {
        mermaidPromise = import('mermaid').then((mod) => mod.default);
    }
    const mermaid = await mermaidPromise;
    const theme = isDark ? 'dark' : 'default';
    if (lastInitializedTheme !== theme) {
        mermaid.initialize({
            startOnLoad: false,
            securityLevel: 'strict',
            theme,
            htmlLabels: false,
            flowchart: { htmlLabels: false },
            sequence: { useMaxWidth: true },
            er: { useMaxWidth: true },
            class: { htmlLabels: false },
            state: { dividerMargin: 10 },
        });
        lastInitializedTheme = theme;
    }
    return mermaid;
}

const darkModeListeners = new Set<(dark: boolean) => void>();
let sharedDarkObserver: MutationObserver | null = null;

function subscribeDocumentDarkMode(listener: (dark: boolean) => void): () => void {
    const root = document.documentElement;
    darkModeListeners.add(listener);
    if (!sharedDarkObserver) {
        sharedDarkObserver = new MutationObserver(() => {
            const dark = root.classList.contains('dark');
            for (const notify of darkModeListeners) notify(dark);
        });
        sharedDarkObserver.observe(root, { attributes: true, attributeFilter: ['class'] });
    }
    listener(root.classList.contains('dark'));
    return () => {
        darkModeListeners.delete(listener);
        if (darkModeListeners.size === 0 && sharedDarkObserver) {
            sharedDarkObserver.disconnect();
            sharedDarkObserver = null;
        }
    };
}

function useDocumentDarkMode(): boolean {
    const [isDark, setIsDark] = useState(
        () => typeof document !== 'undefined' && document.documentElement.classList.contains('dark'),
    );

    useEffect(() => {
        if (typeof document === 'undefined') return;
        return subscribeDocumentDarkMode(setIsDark);
    }, []);

    return isDark;
}

interface MermaidDiagramViewProps {
    code: string;
}

/**
 * Lazy-loaded, CSP-safe Mermaid diagram preview renderer with syntax validation.
 */
export function MermaidDiagramView({ code }: MermaidDiagramViewProps) {
    const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
    const isDark = useDocumentDarkMode();
    const [svgMarkup, setSvgMarkup] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [rendering, setRendering] = useState(false);

    useEffect(() => {
        let cancelled = false;
        const sizeError = validateMermaidSource(code);
        if (sizeError) {
            setError(sizeError);
            if (!code.trim()) setSvgMarkup('');
            setRendering(false);
            return;
        }

        setRendering(true);
        const timer = window.setTimeout(async () => {
            try {
                const mermaid = await getMermaid(isDark);
                if (cancelled) return;
                const renderId = `devledger-mermaid-${reactId}-${Date.now()}`;
                const { svg } = await mermaid.render(renderId, code);
                if (cancelled) return;
                setSvgMarkup(sanitizeMermaidSvg(svg));
                setError(null);
            } catch (caught) {
                if (cancelled) return;
                setError(formatMermaidRenderError(caught));
            } finally {
                if (!cancelled) setRendering(false);
            }
        }, 160);

        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [code, isDark, reactId]);

    return (
        <div
            contentEditable={false}
            className="note-mermaid-preview relative overflow-x-auto bg-card/70 px-4 py-4"
        >
            {rendering && !svgMarkup && !error && (
                <div className="py-6 text-center text-xs text-muted-foreground">
                    Rendering Mermaid diagram…
                </div>
            )}
            {error && (
                <div
                    role="alert"
                    className="mb-3 flex items-start gap-2 rounded-lg border border-danger/35 bg-danger/10 px-3 py-2 text-xs text-danger"
                >
                    <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                    <div className="min-w-0 space-y-0.5">
                        <p className="font-medium">Mermaid syntax error</p>
                        <p className="break-words text-danger/90">{error}</p>
                    </div>
                </div>
            )}
            {svgMarkup ? (
                <div
                    className="flex min-w-0 justify-center [&_svg]:h-auto [&_svg]:max-w-full"
                    dangerouslySetInnerHTML={{ __html: svgMarkup }}
                />
            ) : (
                !error &&
                !rendering && (
                    <div className="py-6 text-center text-xs text-muted-foreground">
                        Switch to Source or Split view to author a Mermaid diagram.
                    </div>
                )
            )}
        </div>
    );
}
