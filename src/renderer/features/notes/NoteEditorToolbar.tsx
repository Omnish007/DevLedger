import { useEditorState, type Editor } from '@tiptap/react';
import { Bold, CheckSquare, Heading2, Italic, List, ListOrdered, Quote } from 'lucide-react';
import type { SmartDateReference } from '@domain/smart-date-markdown';
import { Button } from '@/components/ui/button';
import { ButtonGroup } from '@/components/ui/button-group';
import { NoteTableToolbarMenu } from './NoteTableControls';
import { SmartDateInsert } from './SmartDateInsert';

interface NoteEditorToolbarProps {
    editor: Editor | null;
    onInsertDate: (reference: SmartDateReference) => void;
}

export function NoteEditorToolbar({ editor, onInsertDate }: NoteEditorToolbarProps) {
    const activeEditor = editor && !editor.isDestroyed ? editor : null;
    const editorFlags = useEditorState({
        editor: activeEditor,
        selector: ({ editor: instance }) => ({
            bold: Boolean(instance?.isActive('bold')),
            italic: Boolean(instance?.isActive('italic')),
            heading: Boolean(instance?.isActive('heading')),
            bulletList: Boolean(instance?.isActive('bulletList')),
            orderedList: Boolean(instance?.isActive('orderedList')),
            taskList: Boolean(instance?.isActive('taskList')),
            blockquote: Boolean(instance?.isActive('blockquote')),
            inTable: Boolean(instance?.isActive('table')),
        }),
    });
    const actions = [
        {
            label: 'Bold',
            icon: Bold,
            run: () => activeEditor?.chain().focus().toggleBold().run(),
            active: Boolean(editorFlags?.bold),
        },
        {
            label: 'Italic',
            icon: Italic,
            run: () => activeEditor?.chain().focus().toggleItalic().run(),
            active: Boolean(editorFlags?.italic),
        },
        {
            label: 'Heading',
            icon: Heading2,
            run: () => activeEditor?.chain().focus().toggleHeading({ level: 2 }).run(),
            active: Boolean(editorFlags?.heading),
        },
        {
            label: 'Bulleted list',
            icon: List,
            run: () => activeEditor?.chain().focus().toggleBulletList().run(),
            active: Boolean(editorFlags?.bulletList),
        },
        {
            label: 'Numbered list',
            icon: ListOrdered,
            run: () => activeEditor?.chain().focus().toggleOrderedList().run(),
            active: Boolean(editorFlags?.orderedList),
        },
        {
            label: 'Checklist',
            icon: CheckSquare,
            run: () => activeEditor?.chain().focus().toggleTaskList().run(),
            active: Boolean(editorFlags?.taskList),
        },
        {
            label: 'Quote',
            icon: Quote,
            run: () => activeEditor?.chain().focus().toggleBlockquote().run(),
            active: Boolean(editorFlags?.blockquote),
        },
    ];

    return (
        <div className="notes-editor-toolbar shrink-0 px-4 py-1 sm:px-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1">
                    <ButtonGroup className="flex-wrap">
                        {actions.map((item) => {
                            const Icon = item.icon;
                            return (
                                <Button
                                    key={item.label}
                                    type="button"
                                    variant={item.active ? 'secondary' : 'ghost'}
                                    size="icon"
                                    className="size-7.5"
                                    title={item.label}
                                    aria-label={item.label}
                                    onClick={item.run}
                                >
                                    <Icon className="size-3.5" />
                                </Button>
                            );
                        })}
                    </ButtonGroup>
                    <span className="mx-0.5 h-4 w-px bg-border/80" aria-hidden="true" />
                    <NoteTableToolbarMenu editor={activeEditor} inTable={Boolean(editorFlags?.inTable)} />
                </div>
                <div className="flex items-center gap-1">
                    <SmartDateInsert onInsert={onInsertDate} />
                </div>
            </div>
        </div>
    );
}
