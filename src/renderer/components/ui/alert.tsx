import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const alertVariants = cva(
    'relative grid w-full grid-cols-[0_1fr] items-start gap-y-0.5 rounded-xl border border-border px-4 py-3 text-sm shadow-[var(--shadow-xs)] has-[>svg]:grid-cols-[calc(var(--spacing)*4)_1fr] has-[>svg]:gap-x-3 [&>svg]:size-4 [&>svg]:translate-y-0.5 [&>svg]:text-current',
    {
        variants: {
            variant: {
                default: 'bg-card text-card-foreground',
                destructive:
                    'border-danger/20 bg-danger-subtle text-danger-foreground *:data-[slot=alert-description]:text-danger-foreground/90 [&>svg]:text-danger',
                success:
                    'border-success/20 bg-success-subtle text-success-foreground *:data-[slot=alert-description]:text-success-foreground/90 [&>svg]:text-success',
                warning:
                    'border-warning/20 bg-warning-subtle text-warning-foreground *:data-[slot=alert-description]:text-warning-foreground/90 [&>svg]:text-warning',
                info: 'border-info/20 bg-info-subtle text-info-foreground *:data-[slot=alert-description]:text-info-foreground/90 [&>svg]:text-info',
            },
        },
        defaultVariants: { variant: 'default' },
    },
);

function Alert({
    className,
    variant,
    ...props
}: React.ComponentProps<'div'> & VariantProps<typeof alertVariants>) {
    return (
        <div
            data-slot="alert"
            role="alert"
            className={cn(alertVariants({ variant }), className)}
            {...props}
        />
    );
}

function AlertTitle({ className, ...props }: React.ComponentProps<'div'>) {
    return (
        <div
            data-slot="alert-title"
            className={cn('col-start-2 line-clamp-1 min-h-4 font-medium tracking-tight', className)}
            {...props}
        />
    );
}

function AlertDescription({ className, ...props }: React.ComponentProps<'div'>) {
    return (
        <div
            data-slot="alert-description"
            className={cn(
                'col-start-2 grid justify-items-start gap-1 text-sm text-muted-foreground [&_p]:leading-relaxed',
                className,
            )}
            {...props}
        />
    );
}

export { Alert, AlertTitle, AlertDescription, alertVariants };
