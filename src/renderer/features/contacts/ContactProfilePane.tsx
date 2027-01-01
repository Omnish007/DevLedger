import { Building2, FolderKanban, Mail, Pencil, Phone, Trash2, UserRound } from 'lucide-react';
import type { ContactRecord, WorkspaceNavigationTarget } from '@shared/contracts';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { RecordConnectionsPanel } from '@/components/shared/RecordConnectionsPanel';
import { contactInitials } from '@/lib/utils';

interface ContactProfilePaneProps {
    contact: ContactRecord;
    projectNames: Record<string, string>;
    onEdit: (contact: ContactRecord) => void;
    onDelete: (contact: ContactRecord) => void;
    onNavigateTarget: (target: WorkspaceNavigationTarget) => void;
}

export function ContactProfilePane({
    contact,
    projectNames,
    onEdit,
    onDelete,
    onNavigateTarget,
}: ContactProfilePaneProps) {
    const initials = contactInitials(contact.name);
    const attributeEntries = Object.entries(contact.customAttributes ?? {});

    return (
        <section className="flex min-w-0 flex-col divide-y divide-border/70 overflow-y-auto p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-4 pb-5">
                <div className="flex min-w-0 items-center gap-3.5">
                    <Avatar className="size-11 rounded-lg border border-border/75 bg-surface-subtle">
                        <AvatarFallback className="rounded-lg text-sm font-medium">
                            {initials || <UserRound className="size-4" />}
                        </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0">
                        <h2 className="truncate text-[17px] font-semibold tracking-[-0.015em] text-foreground">
                            {contact.name}
                        </h2>
                        <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                            <span className="capitalize">{contact.role.replaceAll('_', ' ')}</span>
                            {contact.company && (
                                <>
                                    <span aria-hidden="true" className="opacity-45">
                                        ·
                                    </span>
                                    <span>{contact.company}</span>
                                </>
                            )}
                        </p>
                    </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-8 gap-1.5 px-3 text-xs"
                        onClick={() => onEdit(contact)}
                    >
                        <Pencil className="size-3.5" />
                        Edit
                    </Button>
                    <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="size-8 text-muted-foreground hover:text-danger-foreground"
                        onClick={() => onDelete(contact)}
                        aria-label={`Move ${contact.name} to trash`}
                    >
                        <Trash2 className="size-3.5" />
                    </Button>
                </div>
            </div>

            <dl className="grid grid-cols-1 gap-4 py-4 text-xs sm:grid-cols-3">
                <div className="min-w-0">
                    <dt className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                        <Mail className="size-3" />
                        Email
                    </dt>
                    <dd className="mt-1">
                        {contact.email ? (
                            <a
                                href={`mailto:${contact.email}`}
                                className="inline-flex min-h-6 max-w-full items-center truncate text-[13px] font-medium text-foreground hover:text-primary hover:underline"
                            >
                                {contact.email}
                            </a>
                        ) : (
                            <span className="text-[13px] text-muted-foreground/55">—</span>
                        )}
                    </dd>
                </div>
                <div className="min-w-0">
                    <dt className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                        <Phone className="size-3" />
                        Phone
                    </dt>
                    <dd className="mt-1">
                        {contact.phone ? (
                            <a
                                href={`tel:${contact.phone}`}
                                className="inline-flex min-h-6 max-w-full items-center truncate font-mono text-[12.5px] font-medium text-foreground hover:text-primary hover:underline"
                            >
                                {contact.phone}
                            </a>
                        ) : (
                            <span className="text-[13px] text-muted-foreground/55">—</span>
                        )}
                    </dd>
                </div>
                <div className="min-w-0">
                    <dt className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                        <Building2 className="size-3" />
                        Company
                    </dt>
                    <dd
                        className={`mt-1 min-h-6 truncate text-[13px] ${contact.company ? 'font-medium text-foreground' : 'text-muted-foreground/55'}`}
                    >
                        {contact.company || '—'}
                    </dd>
                </div>
            </dl>

            {contact.projectIds.length > 0 && (
                <div className="py-4">
                    <h3 className="mb-2 text-[11px] font-medium text-muted-foreground">
                        Associated projects
                    </h3>
                    <div className="flex flex-wrap gap-1.5">
                        {contact.projectIds.map((pid) => (
                            <button
                                key={pid}
                                type="button"
                                onClick={() => onNavigateTarget({ view: 'projects', recordId: pid })}
                                className="inline-flex min-h-7 items-center gap-1.5 rounded-md border border-border/75 bg-surface-subtle/50 px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover"
                            >
                                <FolderKanban className="size-3 text-muted-foreground" />
                                {projectNames[pid] ?? 'Project'}
                            </button>
                        ))}
                    </div>
                </div>
            )}

            {(contact.notes || attributeEntries.length > 0) && (
                <div className="space-y-4 py-4">
                    {contact.notes && (
                        <div>
                            <h3 className="mb-1.5 text-[11px] font-medium text-muted-foreground">Notes</h3>
                            <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-foreground/90">
                                {contact.notes}
                            </p>
                        </div>
                    )}
                    {attributeEntries.length > 0 && (
                        <div>
                            <h3 className="mb-2 text-[11px] font-medium text-muted-foreground">
                                Custom details
                            </h3>
                            <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
                                {attributeEntries.map(([key, value]) => (
                                    <div key={key} className="min-w-0">
                                        <dt className="truncate text-[11px] text-muted-foreground">{key}</dt>
                                        <dd className="mt-0.5 truncate text-[13px] font-medium text-foreground">
                                            {value}
                                        </dd>
                                    </div>
                                ))}
                            </dl>
                        </div>
                    )}
                </div>
            )}

            <div className="pt-4">
                <RecordConnectionsPanel
                    entityType="contact"
                    entityId={contact.id}
                    headingLevel="h3"
                    onNavigate={onNavigateTarget}
                />
            </div>
        </section>
    );
}
