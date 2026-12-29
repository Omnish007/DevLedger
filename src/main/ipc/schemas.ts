import { z } from 'zod';

export const projectInput = z.object({
    name: z.string().trim().min(1).max(160),
    description: z.string().max(10_000).optional(),
    type: z.enum(['greenfield', 'ongoing']),
    slug: z.string().max(60).nullable().optional(),
    aliases: z.array(z.string().max(80)).max(20).optional(),
    cloudMcpAllowed: z.boolean().optional(),
    repoPath: z.string().max(500).nullable().optional(),
});
export const projectUpdate = projectInput
    .partial()
    .extend({ status: z.enum(['active', 'on_hold', 'completed', 'archived']).optional() });
export const contactInput = z.object({
    name: z.string().trim().min(1).max(160),
    role: z.string().max(80).optional(),
    company: z.string().max(160).optional(),
    email: z.string().max(254).optional(),
    phone: z.string().max(80).optional(),
    notes: z.string().max(10_000).optional(),
    customAttributes: z
        .record(z.string().max(40), z.string().max(500))
        .refine((value) => Object.keys(value).length <= 20, 'At most 20 custom attributes are allowed.')
        .optional(),
    projectId: z.string().uuid().nullable().optional(),
});
export const noteInput = z.object({
    projectId: z.string().uuid().nullable().optional(),
    folderId: z.string().uuid().nullable().optional(),
    title: z.string().max(240).default('Untitled note'),
    content: z.string().max(2_000_000),
    isPinned: z.boolean().optional(),
    expectedVersion: z.number().int().min(1).optional(),
    aiSummary: z.string().max(320).optional(),
    aiKeyFacts: z.array(z.string().max(200)).max(12).optional(),
    aiSearchTerms: z.array(z.string().max(64)).max(20).optional(),
    lifecycleStatus: z
        .enum(['active', 'proposed', 'accepted', 'superseded', 'deprecated', 'resolved'])
        .optional(),
    supersededById: z.string().uuid().nullable().optional(),
});
export const noteUpdate = z.object({
    projectId: z.string().uuid().nullable().optional(),
    folderId: z.string().uuid().nullable().optional(),
    title: z.string().max(240).optional(),
    content: z.string().max(2_000_000).optional(),
    isPinned: z.boolean().optional(),
    expectedVersion: z.number().int().min(1).optional(),
    aiSummary: z.string().max(320).optional(),
    aiKeyFacts: z.array(z.string().max(200)).max(12).optional(),
    aiSearchTerms: z.array(z.string().max(64)).max(20).optional(),
    lifecycleStatus: z
        .enum(['active', 'proposed', 'accepted', 'superseded', 'deprecated', 'resolved'])
        .optional(),
    supersededById: z.string().uuid().nullable().optional(),
});
export const taskInput = z.object({
    projectId: z.string().uuid(),
    parentId: z.string().uuid().nullable().optional(),
    title: z.string().trim().min(1).max(240),
    description: z.string().max(50_000).optional(),
    priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
    dueAt: z.string().datetime().nullable().optional(),
    dueDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .nullable()
        .optional(),
    estimateMinutes: z.number().int().min(0).max(525_600).nullable().optional(),
});
export const taskUpdate = taskInput.partial().extend({
    status: z.enum(['not_started', 'in_progress', 'blocked', 'waiting', 'completed', 'cancelled']).optional(),
});
export const searchInput = z.object({
    query: z.string().trim().min(1).max(300),
    queries: z.array(z.string().trim().min(1).max(300)).max(4).optional(),
    projectId: z.string().uuid().nullable().optional(),
    types: z
        .array(z.enum(['project', 'note', 'task', 'document', 'contact']))
        .max(5)
        .optional(),
    limit: z.number().int().min(1).max(50).optional(),
    includeArchived: z.boolean().optional(),
    timeZone: z.string().max(64).optional(),
});
export const idInput = z.string().uuid();
export const projectFilter = z.string().uuid().nullable().optional();
export const pageRequest = z
    .object({
        limit: z.number().int().min(1).max(200).optional(),
        offset: z.number().int().min(0).max(10_000_000).optional(),
        query: z.string().max(200).optional(),
        projectId: z.string().uuid().nullable().optional(),
        status: z
            .enum(['not_started', 'in_progress', 'blocked', 'waiting', 'completed', 'cancelled'])
            .optional(),
        includeArchived: z.boolean().optional(),
        includeCompleted: z.boolean().optional(),
        includeLocked: z.boolean().optional(),
    })
    .optional();
export const operationsPageRequest = z
    .object({
        limit: z.number().int().min(1).max(200).optional(),
        offset: z.number().int().min(0).max(10_000_000).optional(),
    })
    .optional();
export const blockerPageRequest = operationsPageRequest
    .unwrap()
    .extend({ taskId: idInput.optional(), includeResolved: z.boolean().optional() })
    .optional();
export const reminderPageRequest = operationsPageRequest
    .unwrap()
    .extend({
        entityType: z.enum(['task', 'project', 'contact', 'note']).optional(),
        entityId: idInput.optional(),
        status: z.enum(['scheduled', 'delivered', 'snoozed', 'dismissed', 'cancelled']).optional(),
    })
    .optional();
export const noInput = z.undefined();
export const entityType = z.enum(['project', 'note', 'task', 'document', 'contact']);
export const noteTemplateInput = z.object({
    name: z.string().trim().min(1).max(120),
    category: z.string().trim().min(1).max(60).optional(),
    description: z.string().max(300).optional(),
    contentMarkdown: z.string().trim().min(1).max(200_000),
});
export const noteTemplateUpdate = noteTemplateInput.partial();
export const taskFromNoteInput = z.object({
    noteId: idInput,
    projectId: z.string().uuid().nullable().optional(),
    title: z.string().trim().min(1).max(200),
    description: z.string().max(50_000).optional(),
    priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
    dueDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .nullable()
        .optional(),
    dueAt: z.string().datetime().nullable().optional(),
    sourceBlockId: z.string().max(160).optional(),
    sourceSnippet: z.string().max(500).optional(),
    allowDuplicate: z.boolean().optional(),
});
export const captureTaskInput = taskInput.extend({
    startTimer: z.boolean().optional(),
});
export const bulkTaskAction = z.discriminatedUnion('type', [
    z.object({
        type: z.literal('status'),
        status: z.enum(['not_started', 'in_progress', 'blocked', 'waiting', 'completed', 'cancelled']),
    }),
    z.object({ type: z.literal('move_project'), projectId: idInput }),
    z.object({ type: z.literal('add_tag'), tagId: idInput }),
    z.object({ type: z.literal('remove_tag'), tagId: idInput }),
    z.object({ type: z.literal('archive'), archived: z.boolean() }),
    z.object({ type: z.literal('delete') }),
]);
export const bulkNoteAction = z.discriminatedUnion('type', [
    z.object({ type: z.literal('move_project'), projectId: idInput.nullable() }),
    z.object({ type: z.literal('add_tag'), tagId: idInput }),
    z.object({ type: z.literal('remove_tag'), tagId: idInput }),
    z.object({ type: z.literal('archive'), archived: z.boolean() }),
    z.object({ type: z.literal('delete') }),
]);
export const bulkDocumentAction = z.discriminatedUnion('type', [
    z.object({ type: z.literal('move_project'), projectId: idInput.nullable() }),
    z.object({ type: z.literal('add_tag'), tagId: idInput }),
    z.object({ type: z.literal('remove_tag'), tagId: idInput }),
    z.object({ type: z.literal('archive'), archived: z.boolean() }),
    z.object({ type: z.literal('delete') }),
]);
export const trashPageRequest = pageRequest.unwrap().extend({ entityType: entityType.optional() }).optional();
