import { useId } from 'react';
import { useFieldArray, type UseFormReturn } from 'react-hook-form';
import { AlertTriangle, Plus, X } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { RemoteRecordPicker } from '@/components/shared/RemoteRecordPicker';
import type { ContactFormValues } from './contact-form-schema';

const STANDARD_ROLES = [
    'client',
    'project_manager',
    'technical_manager',
    'developer',
    'designer',
    'vendor',
    'other',
];

interface ContactFormDialogProps {
    open: boolean;
    editing: boolean;
    busy: boolean;
    form: UseFormReturn<ContactFormValues>;
    projectNames: Record<string, string>;
    onOpenChange: (next: boolean) => void;
    onSubmit: (values: ContactFormValues) => Promise<void>;
}

export function ContactFormDialog({
    open,
    editing,
    busy,
    form,
    projectNames,
    onOpenChange,
    onSubmit,
}: ContactFormDialogProps) {
    const projectFieldId = useId();
    const {
        fields: attributeFields,
        append: appendAttribute,
        remove: removeAttribute,
    } = useFieldArray({ control: form.control, name: 'customAttributes' });
    const [role, projectId] = form.watch(['role', 'projectId']);

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{editing ? 'Edit contact' : 'Add a contact'}</DialogTitle>
                    <DialogDescription>Store local contact details and link to a project.</DialogDescription>
                </DialogHeader>
                <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-3 text-xs font-medium">
                    <label className="block space-y-1">
                        Name
                        <Input
                            autoFocus
                            {...form.register('name')}
                            maxLength={160}
                            placeholder="Full name"
                            aria-invalid={Boolean(form.formState.errors.name)}
                        />
                        {form.formState.errors.name && (
                            <p role="alert" className="text-xs font-normal text-destructive">
                                {form.formState.errors.name.message}
                            </p>
                        )}
                    </label>
                    <div className="grid grid-cols-2 gap-3">
                        <label className="block space-y-1">
                            Role
                            <NativeSelect
                                {...form.register('role')}
                                aria-invalid={Boolean(form.formState.errors.role)}
                                className="h-9 w-full text-xs"
                            >
                                <NativeSelectOption value="client">Main client</NativeSelectOption>
                                <NativeSelectOption value="project_manager">
                                    Project manager
                                </NativeSelectOption>
                                <NativeSelectOption value="technical_manager">
                                    Technical manager
                                </NativeSelectOption>
                                <NativeSelectOption value="developer">Developer</NativeSelectOption>
                                <NativeSelectOption value="designer">Designer</NativeSelectOption>
                                <NativeSelectOption value="vendor">Vendor</NativeSelectOption>
                                <NativeSelectOption value="other">Other</NativeSelectOption>
                                {!STANDARD_ROLES.includes(role) && (
                                    <NativeSelectOption value={role}>
                                        {role.replaceAll('_', ' ')}
                                    </NativeSelectOption>
                                )}
                            </NativeSelect>
                            {form.formState.errors.role && (
                                <p role="alert" className="text-xs font-normal text-destructive">
                                    {form.formState.errors.role.message}
                                </p>
                            )}
                        </label>
                        <div className="space-y-1">
                            <Label htmlFor={projectFieldId} className="text-xs font-medium">
                                Project
                            </Label>
                            <RemoteRecordPicker
                                id={projectFieldId}
                                entityType="project"
                                value={projectId}
                                onValueChange={(v) => form.setValue('projectId', v, { shouldDirty: true })}
                                placeholder="No project"
                                selectedLabel={projectNames[projectId]}
                            />
                        </div>
                    </div>
                    <label className="block space-y-1">
                        Company
                        <Input {...form.register('company')} maxLength={160} />
                    </label>
                    <div className="grid grid-cols-2 gap-3">
                        <label className="block space-y-1">
                            Email
                            <Input
                                type="email"
                                {...form.register('email')}
                                maxLength={254}
                                aria-invalid={Boolean(form.formState.errors.email)}
                            />
                            {form.formState.errors.email && (
                                <p role="alert" className="text-xs font-normal text-destructive">
                                    {form.formState.errors.email.message}
                                </p>
                            )}
                        </label>
                        <label className="block space-y-1">
                            Phone
                            <Input {...form.register('phone')} maxLength={80} />
                        </label>
                    </div>
                    <label className="block space-y-1">
                        Notes
                        <Textarea {...form.register('notes')} rows={2} maxLength={10000} />
                    </label>
                    <section className="space-y-2 rounded-md border border-border p-2.5">
                        <div className="flex items-center justify-between">
                            <span>Custom fields</span>
                            <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 text-xs"
                                onClick={() => appendAttribute({ key: '', value: '' })}
                                disabled={attributeFields.length >= 20}
                            >
                                <Plus className="size-3" />
                                Add
                            </Button>
                        </div>
                        {attributeFields.map((field, idx) => {
                            const rowError = form.formState.errors.customAttributes?.[idx];
                            const keyError = rowError?.key;
                            const valueError = rowError?.value;
                            return (
                                <div key={field.id} className="space-y-1">
                                    <div className="grid grid-cols-[1fr_1fr_auto] gap-1.5">
                                        <Input
                                            placeholder="Field"
                                            maxLength={40}
                                            aria-invalid={Boolean(keyError)}
                                            {...form.register(`customAttributes.${idx}.key`)}
                                        />
                                        <Input
                                            placeholder="Value"
                                            maxLength={500}
                                            aria-invalid={Boolean(valueError)}
                                            {...form.register(`customAttributes.${idx}.value`)}
                                        />
                                        <Button
                                            type="button"
                                            size="icon"
                                            variant="ghost"
                                            className="size-8"
                                            aria-label={`Remove custom field ${idx + 1}`}
                                            onClick={() => removeAttribute(idx)}
                                        >
                                            <X className="size-3.5" />
                                        </Button>
                                    </div>
                                    {keyError?.message && (
                                        <p role="alert" className="text-xs font-normal text-destructive">
                                            {keyError.message}
                                        </p>
                                    )}
                                    {valueError?.message && valueError.message !== keyError?.message && (
                                        <p role="alert" className="text-xs font-normal text-destructive">
                                            {valueError.message}
                                        </p>
                                    )}
                                </div>
                            );
                        })}
                    </section>
                    {form.formState.errors.root?.message && (
                        <Alert variant="destructive">
                            <AlertTriangle className="size-4" />
                            <AlertDescription>{form.formState.errors.root.message}</AlertDescription>
                        </Alert>
                    )}
                    <DialogFooter>
                        <Button
                            variant="outline"
                            type="button"
                            disabled={busy}
                            onClick={() => onOpenChange(false)}
                        >
                            Cancel
                        </Button>
                        <Button type="submit" disabled={busy}>
                            {busy ? 'Saving…' : 'Save'}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
