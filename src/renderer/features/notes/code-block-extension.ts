import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { createLowlight } from 'lowlight';
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import css from 'highlight.js/lib/languages/css';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import go from 'highlight.js/lib/languages/go';
import ini from 'highlight.js/lib/languages/ini';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import markdown from 'highlight.js/lib/languages/markdown';
import php from 'highlight.js/lib/languages/php';
import properties from 'highlight.js/lib/languages/properties';
import python from 'highlight.js/lib/languages/python';
import ruby from 'highlight.js/lib/languages/ruby';
import rust from 'highlight.js/lib/languages/rust';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';
import { CodeBlockNodeView } from './CodeBlockNodeView';

export interface CodeLanguageOption {
    value: string;
    label: string;
}

export const AUTO_LANGUAGE_VALUE = '__auto__';
export const PLAIN_LANGUAGE_VALUE = 'plaintext';

export const SUPPORTED_CODE_LANGUAGES: readonly CodeLanguageOption[] = [
    { value: AUTO_LANGUAGE_VALUE, label: 'Auto-detect' },
    { value: PLAIN_LANGUAGE_VALUE, label: 'Plain text' },
    { value: 'mermaid', label: 'Mermaid diagram' },
    { value: 'typescript', label: 'TypeScript' },
    { value: 'tsx', label: 'TSX (React)' },
    { value: 'javascript', label: 'JavaScript' },
    { value: 'jsx', label: 'JSX (React)' },
    { value: 'python', label: 'Python' },
    { value: 'java', label: 'Java' },
    { value: 'c', label: 'C' },
    { value: 'cpp', label: 'C++' },
    { value: 'csharp', label: 'C#' },
    { value: 'go', label: 'Go' },
    { value: 'rust', label: 'Rust' },
    { value: 'php', label: 'PHP' },
    { value: 'ruby', label: 'Ruby' },
    { value: 'html', label: 'HTML / XML' },
    { value: 'css', label: 'CSS' },
    { value: 'json', label: 'JSON' },
    { value: 'yaml', label: 'YAML' },
    { value: 'sql', label: 'SQL' },
    { value: 'bash', label: 'Bash / Shell' },
    { value: 'markdown', label: 'Markdown' },
    { value: 'dockerfile', label: 'Dockerfile' },
    { value: 'env', label: '.env / Config' },
];

const LANGUAGE_ALIASES: Record<string, string> = {
    js: 'javascript',
    mjs: 'javascript',
    cjs: 'javascript',
    ts: 'typescript',
    mts: 'typescript',
    cts: 'typescript',
    py: 'python',
    rb: 'ruby',
    cs: 'csharp',
    rs: 'rust',
    golang: 'go',
    yml: 'yaml',
    sh: 'bash',
    shell: 'bash',
    zsh: 'bash',
    md: 'markdown',
    docker: 'dockerfile',
    dotenv: 'env',
    ini: 'env',
    xml: 'html',
    svg: 'html',
};

/**
 * Normalizes fenced language tags or aliases to canonical option values.
 */
export function normalizeCodeLanguage(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const cleaned = raw.trim().toLowerCase();
    if (!cleaned || cleaned === AUTO_LANGUAGE_VALUE) return null;
    if (cleaned === PLAIN_LANGUAGE_VALUE || cleaned === 'text' || cleaned === 'txt') {
        return PLAIN_LANGUAGE_VALUE;
    }
    return LANGUAGE_ALIASES[cleaned] ?? cleaned;
}

/**
 * Builds an isolated Lowlight syntax registry covering all 21 required languages and aliases.
 */
export function createDevLedgerLowlight() {
    const lowlight = createLowlight({
        javascript,
        js: javascript,
        jsx: javascript,
        mjs: javascript,
        cjs: javascript,
        typescript,
        ts: typescript,
        tsx: typescript,
        python,
        py: python,
        java,
        c,
        h: c,
        cpp,
        cc: cpp,
        cxx: cpp,
        hpp: cpp,
        csharp,
        cs: csharp,
        go,
        golang: go,
        rust,
        rs: rust,
        php,
        ruby,
        rb: ruby,
        xml,
        html: xml,
        svg: xml,
        css,
        json,
        yaml,
        yml: yaml,
        sql,
        bash,
        sh: bash,
        shell: bash,
        zsh: bash,
        markdown,
        md: markdown,
        dockerfile,
        docker: dockerfile,
        ini,
        env: ini,
        dotenv: ini,
        properties,
    });
    return lowlight;
}

const lowlight = createDevLedgerLowlight();

/**
 * Syntax-highlighted TipTap CodeBlock extension with line numbers, copy action, and Mermaid delegation.
 */
export const DevLedgerCodeBlock = CodeBlockLowlight.extend({
    addAttributes() {
        return {
            ...this.parent?.(),
            language: {
                default: null,
                parseHTML: (element: HTMLElement) => {
                    const attrLang = element.getAttribute('data-language');
                    if (attrLang) return normalizeCodeLanguage(attrLang);
                    const classList = Array.from(element.firstElementChild?.classList ?? []);
                    const matched = classList.find((name) => name.startsWith('language-'));
                    return normalizeCodeLanguage(matched?.slice('language-'.length));
                },
                renderHTML: (attributes: Record<string, unknown>) => {
                    const normalized = normalizeCodeLanguage(attributes['language']);
                    return normalized ? { 'data-language': normalized } : {};
                },
            },
        };
    },

    addNodeView() {
        return ReactNodeViewRenderer(CodeBlockNodeView);
    },
}).configure({
    lowlight,
    defaultLanguage: null,
    enableTabIndentation: true,
    tabSize: 2,
});
