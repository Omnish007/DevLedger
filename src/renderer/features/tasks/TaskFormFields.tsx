import { useId, type ReactNode } from 'react';
import type { UseFormRegisterReturn } from 'react-hook-form';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { RemoteRecordPicker } from '@/components/shared/RemoteRecordPicker';

interface TaskTextFieldsProps {
    titleProps: UseFormRegisterReturn;
    descriptionProps: UseFormRegisterReturn;
    titleError?: string | undefined;
    descriptionError?: string | undefined;
    autoFocusTitle?: boolean;
    titlePlaceholder?: string;
    descriptionAriaLabel?: string;
    descriptionPlaceholder?: string;
    descriptionMaxLength?: number;
}

export function TaskTextFields({
    titleProps,
    descriptionProps,
    titleError,
    descriptionError,
    autoFocusTitle = false,
    titlePlaceholder,
    descriptionAriaLabel,
    descriptionPlaceholder,
    descriptionMaxLength,
}: TaskTextFieldsProps) {
    const titleId = useId();
    const titleErrorId = useId();
    const descId = useId();
    const descErrorId = useId();

    return (
        <div className="space-y-3">
            <div className="space-y-1.5">
                <Label htmlFor={titleId} className="text-xs font-medium">
                    Title
                </Label>
                <Input
                    id={titleId}
                    autoFocus={autoFocusTitle}
                    {...titleProps}
                    placeholder={titlePlaceholder}
                    maxLength={240}
                    className="h-10 text-sm font-medium"
                    aria-invalid={Boolean(titleError)}
                    aria-describedby={titleError ? titleErrorId : undefined}
                />
                {titleError && (
                    <p id={titleErrorId} className="text-xs text-danger" role="alert">
                        {titleError}
                    </p>
                )}
            </div>
            <div className="space-y-1.5">
                <Label htmlFor={descId} className="text-xs font-medium">
                    Description <span className="font-normal text-muted-foreground">(optional)</span>
                </Label>
                <Textarea
                    id={descId}
                    aria-label={descriptionAriaLabel}
                    {...descriptionProps}
                    placeholder={descriptionPlaceholder}
                    maxLength={descriptionMaxLength}
                    rows={3}
                    className="resize-y"
                    aria-invalid={Boolean(descriptionError)}
                    aria-describedby={descriptionError ? descErrorId : undefined}
                />
                {descriptionError && (
                    <p id={descErrorId} className="text-xs text-danger" role="alert">
                        {descriptionError}
                    </p>
                )}
            </div>
        </div>
    );
}

interface TaskScheduleFieldsProps {
    leadingField: ReactNode;
    priorityProps: UseFormRegisterReturn;
    priorityAriaLabel?: string;
    dueDateField: ReactNode;
    estimateProps: UseFormRegisterReturn;
    estimateError?: string | undefined;
    estimatePlaceholder?: string;
    parentId: string;
    parentProjectId: string | null;
    parentDisabled?: boolean;
    parentPlaceholder: string;
    selectedParentLabel?: string | undefined;
    onParentChange: (value: string) => void;
    excludeParentTaskId?: string | undefined;
}

export function TaskScheduleFields({
    leadingField,
    priorityProps,
    priorityAriaLabel,
    dueDateField,
    estimateProps,
    estimateError,
    estimatePlaceholder,
    parentId,
    parentProjectId,
    parentDisabled = false,
    parentPlaceholder,
    selectedParentLabel,
    onParentChange,
    excludeParentTaskId,
}: TaskScheduleFieldsProps) {
    const priorityId = useId();
    const estimateId = useId();
    const estimateErrorId = useId();
    const parentFieldId = useId();

    return (
        <div className="space-y-3.5 rounded-xl border border-border/80 bg-surface-subtle/30 p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Schedule & properties
            </p>
            <div className="grid gap-3.5 sm:grid-cols-2">
                {leadingField}

                <div className="space-y-1.5">
                    <Label htmlFor={priorityId} className="text-xs font-medium">
                        Priority
                    </Label>
                    <NativeSelect
                        id={priorityId}
                        aria-label={priorityAriaLabel}
                        {...priorityProps}
                        className="h-9 w-full text-xs"
                    >
                        <NativeSelectOption value="low">Low</NativeSelectOption>
                        <NativeSelectOption value="medium">Medium</NativeSelectOption>
                        <NativeSelectOption value="high">High</NativeSelectOption>
                        <NativeSelectOption value="urgent">Urgent</NativeSelectOption>
                    </NativeSelect>
                </div>

                <div className="sm:col-span-2">{dueDateField}</div>

                <div className="space-y-1.5">
                    <Label htmlFor={estimateId} className="text-xs font-medium">
                        Estimate <span className="font-normal text-muted-foreground">(optional)</span>
                    </Label>
                    <div className="relative">
                        <Input
                            id={estimateId}
                            type="number"
                            min="0"
                            max="525600"
                            {...estimateProps}
                            placeholder={estimatePlaceholder}
                            className="pr-11"
                            aria-invalid={Boolean(estimateError)}
                            aria-describedby={estimateError ? estimateErrorId : undefined}
                        />
                        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
                            min
                        </span>
                    </div>
                    {estimateError && (
                        <p id={estimateErrorId} className="text-xs text-danger" role="alert">
                            {estimateError}
                        </p>
                    )}
                </div>

                <div className="space-y-1.5">
                    <Label htmlFor={parentFieldId} className="text-xs font-medium">
                        Parent task <span className="font-normal text-muted-foreground">(optional)</span>
                    </Label>
                    <RemoteRecordPicker
                        id={parentFieldId}
                        entityType="task"
                        value={parentId}
                        onValueChange={onParentChange}
                        projectId={parentProjectId}
                        includeCompleted={false}
                        excludeId={excludeParentTaskId}
                        disabled={parentDisabled}
                        placeholder={parentPlaceholder}
                        selectedLabel={selectedParentLabel}
                    />
                </div>
            </div>
        </div>
    );
}

interface TaskFormFooterProps {
    errorMessage?: string | undefined;
    busy: boolean;
    submitLabel: string;
    onClose: () => void;
}

export function TaskFormDialogFooter({ errorMessage, busy, submitLabel, onClose }: TaskFormFooterProps) {
    return (
        <div className="shrink-0">
            {errorMessage && (
                <div className="px-6 pt-3">
                    <Alert variant="destructive" className="py-2.5">
                        <AlertDescription>{errorMessage}</AlertDescription>
                    </Alert>
                </div>
            )}
            <div className="flex items-center justify-end gap-2 border-t border-border/75 bg-surface-subtle/45 px-6 py-3.5">
                <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
                    Cancel
                </Button>
                <Button type="submit" disabled={busy}>
                    {submitLabel}
                </Button>
            </div>
        </div>
    );
}
