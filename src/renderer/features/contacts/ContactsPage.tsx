import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertTriangle, Plus, Trash2, UserRound } from 'lucide-react';
import type { ContactInput, ContactRecord, WorkspaceNavigationTarget } from '@shared/contracts';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageControls } from '@/components/shared/PageControls';
import { RemoteRecordPicker } from '@/components/shared/RemoteRecordPicker';
import { SearchFilterInput } from '@/components/shared/SearchFilterInput';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
    Empty,
    EmptyContent,
    EmptyDescription,
    EmptyHeader,
    EmptyMedia,
    EmptyTitle,
} from '@/components/ui/empty';
import { Skeleton } from '@/components/ui/skeleton';
import { useInitialProjectFilter } from '@/hooks/useInitialProjectFilter';
import { usePaginatedFetch } from '@/hooks/usePaginatedFetch';
import { useProjectNames } from '@/hooks/useProjectNames';
import { friendlyError } from '@/lib/utils';
import { ContactFormDialog } from './ContactFormDialog';
import { ContactListSidebar } from './ContactListSidebar';
import { ContactProfilePane } from './ContactProfilePane';
import { contactFormSchema, emptyContactForm, type ContactFormValues } from './contact-form-schema';

interface Props {
    focusContactId?: string | null | undefined;
    initialProjectId?: string | null | undefined;
    onConsumeFocus?: () => void;
    onCreate: (input: ContactInput) => Promise<void>;
    onUpdate: (id: string, input: Partial<ContactInput>) => Promise<void>;
    onRemove: (id: string) => Promise<void>;
    onNavigateTarget: (target: WorkspaceNavigationTarget) => void;
}

const PAGE_SIZE = 30;

export function ContactsPage({
    focusContactId,
    initialProjectId,
    onConsumeFocus,
    onCreate,
    onUpdate,
    onRemove,
    onNavigateTarget,
}: Props) {
    const [open, setOpen] = useState(false);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [focusedContact, setFocusedContact] = useState<ContactRecord | null>(null);
    const focusedContactRef = useRef<ContactRecord | null>(null);
    focusedContactRef.current = focusedContact;
    const [pendingRemoval, setPendingRemoval] = useState<ContactRecord | null>(null);
    const [query, setQuery] = useState('');
    const {
        projectId: filterProjectId,
        setProjectId: setFilterProjectId,
        offset,
        setOffset,
    } = useInitialProjectFilter(initialProjectId, '');
    const deferredQuery = useDeferredValue(query.trim());
    const form = useForm<ContactFormValues>({
        resolver: zodResolver(contactFormSchema),
        defaultValues: emptyContactForm,
        mode: 'onChange',
    });
    const [busy, setBusy] = useState(false);
    const onConsumeFocusRef = useRef(onConsumeFocus);
    onConsumeFocusRef.current = onConsumeFocus;
    const focusRequestRef = useRef(0);

    const fetchContacts = useCallback(
        (requestedOffset: number) =>
            window.devLedger.contacts.listPage({
                limit: PAGE_SIZE,
                offset: requestedOffset,
                query: deferredQuery,
                projectId: filterProjectId || null,
            }),
        [deferredQuery, filterProjectId],
    );

    const {
        items: visible,
        total,
        loading: pageLoading,
        error: pageError,
        setError: setPageError,
        loadPage,
    } = usePaginatedFetch({
        fetcher: fetchContacts,
        offset,
        errorFallback: 'Contacts could not be loaded.',
        onLoaded: (page) => {
            setSelectedId((cur) => {
                if (cur && page.items.some((item) => item.id === cur)) return cur;
                if (cur && focusedContactRef.current?.id === cur) return cur;
                return page.items[0]?.id ?? focusedContactRef.current?.id ?? null;
            });
        },
    });

    useEffect(() => {
        if (initialProjectId && initialProjectId !== filterProjectId) return;
        if (focusContactId) {
            if (pageLoading) return;
            const match = visible.find((item) => item.id === focusContactId);
            if (match) {
                setFocusedContact(null);
                setSelectedId(match.id);
                onConsumeFocusRef.current?.();
                return;
            }
            const requestId = ++focusRequestRef.current;
            let active = true;
            void window.devLedger.contacts
                .get(focusContactId)
                .then((contact) => {
                    if (!active || requestId !== focusRequestRef.current) return;
                    if (contact) {
                        setFocusedContact(contact);
                        setSelectedId(contact.id);
                    } else {
                        setFocusedContact(null);
                    }
                    onConsumeFocusRef.current?.();
                })
                .catch(() => {
                    if (active && requestId === focusRequestRef.current) onConsumeFocusRef.current?.();
                });
            return () => {
                active = false;
            };
        }
        if (initialProjectId) {
            onConsumeFocusRef.current?.();
        }
        return undefined;
    }, [filterProjectId, focusContactId, initialProjectId, pageLoading, visible]);

    const displayContacts = useMemo(() => {
        if (!focusedContact || visible.some((item) => item.id === focusedContact.id)) return visible;
        return [focusedContact, ...visible];
    }, [focusedContact, visible]);

    const { projectNames } = useProjectNames(displayContacts.flatMap((c) => c.projectIds));
    const activeContact =
        displayContacts.find((item) => item.id === selectedId) ?? displayContacts[0] ?? null;

    function beginEdit(contact: ContactRecord) {
        setEditingId(contact.id);
        form.reset({
            name: contact.name,
            role: contact.role || 'other',
            company: contact.company,
            email: contact.email,
            phone: contact.phone,
            notes: contact.notes,
            projectId: contact.projectIds[0] ?? '',
            customAttributes: Object.entries(contact.customAttributes ?? {}).map(([key, value]) => ({
                key,
                value,
            })),
        });
        setOpen(true);
    }

    function resetForm() {
        setEditingId(null);
        form.reset(emptyContactForm);
        form.clearErrors();
    }

    async function submit(values: ContactFormValues) {
        setBusy(true);
        form.clearErrors('root');
        const customAttributes = Object.fromEntries(
            values.customAttributes
                .filter(({ key, value }) => key && value)
                .map(({ key, value }) => [key, value]),
        );
        const input = {
            name: values.name,
            role: values.role,
            company: values.company,
            email: values.email,
            phone: values.phone,
            notes: values.notes,
            customAttributes,
            projectId: values.projectId || null,
        };
        try {
            if (editingId) {
                await onUpdate(editingId, input);
                if (focusedContact?.id === editingId) {
                    const updated = await window.devLedger.contacts.get(editingId).catch(() => null);
                    if (updated) setFocusedContact(updated);
                }
            } else {
                await onCreate(input);
                setOffset(0);
                setFocusedContact(null);
            }
            resetForm();
            setOpen(false);
            await loadPage(editingId ? offset : 0);
        } catch (cause) {
            form.setError('root', {
                type: 'server',
                message: friendlyError(cause, 'Contact could not be saved.'),
            });
        } finally {
            setBusy(false);
        }
    }

    async function confirmRemoval() {
        if (!pendingRemoval) return;
        setBusy(true);
        try {
            const removedId = pendingRemoval.id;
            const deletingSoleOnLaterPage =
                offset > 0 && visible.length <= 1 && visible.some((item) => item.id === removedId);
            await onRemove(removedId);
            if (focusedContact?.id === removedId) setFocusedContact(null);
            setPendingRemoval(null);
            setPageError('');
            const nextOffset = deletingSoleOnLaterPage ? Math.max(0, offset - PAGE_SIZE) : offset;
            if (nextOffset !== offset) setOffset(nextOffset);
            const page = await loadPage(nextOffset);
            if (page && page.items.length === 0 && page.total > 0 && nextOffset > 0) {
                const clamped = Math.max(0, Math.floor((page.total - 1) / PAGE_SIZE) * PAGE_SIZE);
                setOffset(clamped);
            }
        } catch (cause) {
            setPageError(friendlyError(cause, 'Contact could not be removed.'));
        } finally {
            setBusy(false);
        }
    }

    return (
        <div className="workspace-page page-contacts mx-auto space-y-5">
            <PageHeader
                title="Contacts"
                description={total ? `${total} ${total === 1 ? 'contact' : 'contacts'}` : undefined}
                actions={
                    <Button
                        size="sm"
                        onClick={() => {
                            resetForm();
                            setOpen(true);
                        }}
                    >
                        <Plus className="size-3.5" />
                        Add contact
                    </Button>
                }
            />
            {pageError && (
                <Alert variant="destructive">
                    <AlertTriangle className="size-4" />
                    <AlertDescription>{pageError}</AlertDescription>
                </Alert>
            )}

            <div className="workspace-toolbar">
                <SearchFilterInput
                    className="min-w-[220px] max-w-md flex-1"
                    value={query}
                    onValueChange={(next) => {
                        setFocusedContact(null);
                        setOffset(0);
                        setQuery(next);
                    }}
                    placeholder="Filter contacts…"
                    aria-label="Search contacts by name, role or company"
                    clearLabel="Clear contact filter"
                />
                <RemoteRecordPicker
                    entityType="project"
                    value={filterProjectId}
                    onValueChange={(v) => {
                        setFocusedContact(null);
                        setOffset(0);
                        setFilterProjectId(v);
                    }}
                    placeholder="All projects"
                    selectedLabel={projectNames[filterProjectId]}
                    className="w-48"
                />
            </div>

            {pageLoading ? (
                <div
                    role="status"
                    aria-label="Loading contacts"
                    className="contact-shell settings-group grid grid-cols-1 lg:grid-cols-[minmax(280px,330px)_minmax(0,1fr)]"
                >
                    <div className="divide-y divide-border/65 border-b border-border/70 lg:border-b-0 lg:border-r">
                        {Array.from({ length: 5 }).map((_, index) => (
                            <div key={index} className="flex items-center gap-3 px-3.5 py-2.5">
                                <Skeleton className="size-8 rounded-lg" />
                                <div className="flex-1 space-y-1.5">
                                    <Skeleton className="h-3.5 w-2/3 rounded-sm" />
                                    <Skeleton className="h-3 w-1/2 rounded-sm" />
                                </div>
                            </div>
                        ))}
                    </div>
                    <div className="space-y-5 p-5 sm:p-6">
                        <div className="flex items-center gap-3.5">
                            <Skeleton className="size-11 rounded-lg" />
                            <div className="space-y-1.5">
                                <Skeleton className="h-4 w-44 rounded-sm" />
                                <Skeleton className="h-3 w-28 rounded-sm" />
                            </div>
                        </div>
                        <div className="grid grid-cols-3 gap-4 border-t border-border/70 pt-4">
                            <Skeleton className="h-9 rounded-sm" />
                            <Skeleton className="h-9 rounded-sm" />
                            <Skeleton className="h-9 rounded-sm" />
                        </div>
                    </div>
                </div>
            ) : (
                activeContact && (
                    <div className="contact-shell settings-group grid grid-cols-1 lg:grid-cols-[minmax(280px,330px)_minmax(0,1fr)]">
                        <ContactListSidebar
                            contacts={displayContacts}
                            activeContactId={activeContact.id}
                            onSelect={setSelectedId}
                            onEdit={beginEdit}
                            onRequestDelete={setPendingRemoval}
                        />
                        <ContactProfilePane
                            contact={activeContact}
                            projectNames={projectNames}
                            onEdit={beginEdit}
                            onDelete={setPendingRemoval}
                            onNavigateTarget={onNavigateTarget}
                        />
                    </div>
                )
            )}

            {!pageLoading && !displayContacts.length && !pageError && (
                <Empty className="min-h-56">
                    <EmptyHeader>
                        <EmptyMedia variant="icon">
                            <UserRound />
                        </EmptyMedia>
                        <EmptyTitle>
                            {query || filterProjectId ? 'No matching contacts' : 'No contacts yet'}
                        </EmptyTitle>
                        <EmptyDescription>
                            Connect contacts to projects and mention them directly inside Notes with @.
                        </EmptyDescription>
                    </EmptyHeader>
                    <EmptyContent>
                        {query || filterProjectId ? (
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                    setFocusedContact(null);
                                    setOffset(0);
                                    setQuery('');
                                    setFilterProjectId('');
                                }}
                            >
                                Clear filters
                            </Button>
                        ) : (
                            <Button
                                size="sm"
                                onClick={() => {
                                    resetForm();
                                    setOpen(true);
                                }}
                            >
                                <Plus className="size-3.5" />
                                Add first contact
                            </Button>
                        )}
                    </EmptyContent>
                </Empty>
            )}
            <PageControls
                offset={offset}
                limit={PAGE_SIZE}
                total={total}
                disabled={pageLoading}
                onPageChange={(nextOffset) => {
                    setFocusedContact(null);
                    setOffset(nextOffset);
                }}
            />

            <ContactFormDialog
                open={open}
                editing={Boolean(editingId)}
                busy={busy}
                form={form}
                projectNames={projectNames}
                onOpenChange={(next) => {
                    setOpen(next);
                    if (!next) resetForm();
                }}
                onSubmit={submit}
            />

            <AlertDialog
                open={Boolean(pendingRemoval)}
                onOpenChange={(o) => {
                    if (!o && !busy) setPendingRemoval(null);
                }}
            >
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <div className="flex items-start gap-3.5">
                            <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-danger-subtle text-danger-foreground ring-1 ring-danger/25">
                                <Trash2 className="size-4.5" aria-hidden="true" />
                            </div>
                            <div className="min-w-0 flex-1 space-y-1.5 pt-0.5">
                                <AlertDialogTitle>Move contact to trash?</AlertDialogTitle>
                                <AlertDialogDescription>
                                    {pendingRemoval
                                        ? `“${pendingRemoval.name}” will be moved to trash. `
                                        : ''}
                                    Historical activity and note mentions remain intact.
                                </AlertDialogDescription>
                            </div>
                        </div>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
                        <AlertDialogAction
                            disabled={busy}
                            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                            onClick={(e) => {
                                e.preventDefault();
                                void confirmRemoval();
                            }}
                        >
                            Move to trash
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    );
}
