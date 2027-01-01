import { useState } from 'react';
import { BellRing, Check, Clipboard, Monitor, Moon, Sun } from 'lucide-react';
import type { AppMetadata } from '@shared/contracts';
import { DevLedgerLogo } from '@/components/shared/BrandMark';
import { Button } from '@/components/ui/button';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Switch } from '@/components/ui/switch';
import {
    dispatchRendererNotifications,
    getWebNotificationPermission,
    requestWebNotificationPermission,
} from '@/lib/notifications-client';
import { cn, friendlyError } from '@/lib/utils';

interface SettingsGeneralTabProps {
    metadata: AppMetadata | null;
    settings: Record<string, unknown>;
    saving: boolean;
    onUpdateSetting: (key: string, value: unknown) => Promise<void>;
    onSavingChange: (saving: boolean) => void;
    onMessage: (message: string) => void;
    onError: (message: string) => void;
}

const THEME_OPTIONS = [
    {
        value: 'light',
        label: 'Light',
        icon: Sun,
        swatch: 'bg-[#f8f9fb] border-[#e2e5ec]',
        bar: 'bg-[#1e2433]/18',
    },
    {
        value: 'dark',
        label: 'Dark',
        icon: Moon,
        swatch: 'bg-[#161922] border-[#2b3040]',
        bar: 'bg-white/22',
    },
    {
        value: 'system',
        label: 'System',
        icon: Monitor,
        swatch: 'bg-gradient-to-r from-[#f8f9fb] 50% to-[#161922] 50% border-border',
        bar: 'bg-primary/45',
    },
] as const;

export function SettingsGeneralTab({
    metadata,
    settings,
    saving,
    onUpdateSetting,
    onSavingChange,
    onMessage,
    onError,
}: SettingsGeneralTabProps) {
    const [copied, setCopied] = useState(false);
    const [webPerm, setWebPerm] = useState(() => getWebNotificationPermission());

    const theme = typeof settings['theme'] === 'string' ? settings['theme'] : 'system';
    const captureShortcut =
        typeof settings['shortcuts.quickCapture'] === 'string'
            ? settings['shortcuts.quickCapture']
            : 'CommandOrControl+Shift+Space';
    const inAppEnabled = settings['notifications.inApp'] !== false;
    const webPushEnabled = settings['notifications.webPush'] !== false;

    const permDot =
        webPerm === 'granted' ? 'bg-success' : webPerm === 'denied' ? 'bg-danger' : 'bg-muted-foreground/45';

    return (
        <div className="space-y-6">
            {/* 1. Appearance & Shortcuts */}
            <section>
                <p className="settings-group-label">Appearance & shortcuts</p>
                <div className="settings-group">
                    <div className="px-4 py-3.5">
                        <div className="grid gap-2.5 sm:grid-cols-3">
                            {THEME_OPTIONS.map((item) => {
                                const Icon = item.icon;
                                const active = theme === item.value;
                                return (
                                    <button
                                        key={item.value}
                                        type="button"
                                        aria-pressed={active}
                                        onClick={() => void onUpdateSetting('theme', item.value)}
                                        className={cn(
                                            'flex flex-col gap-2 rounded-lg border p-2.5 text-left text-xs font-medium transition-colors',
                                            active
                                                ? 'border-primary/45 bg-accent/65 text-foreground'
                                                : 'border-border/75 bg-surface-subtle/30 text-muted-foreground hover:border-border hover:bg-surface-hover/55 hover:text-foreground',
                                        )}
                                    >
                                        <div
                                            aria-hidden="true"
                                            className={cn(
                                                'flex h-8 w-full items-center gap-1.5 rounded-md border px-2',
                                                item.swatch,
                                            )}
                                        >
                                            <span className={cn('h-1.5 w-7 rounded-full', item.bar)} />
                                            <span className={cn('h-1.5 w-3.5 rounded-full', item.bar)} />
                                        </div>
                                        <div className="flex w-full items-center gap-1.5">
                                            <Icon className="size-3.5 shrink-0 opacity-75" />
                                            <span>{item.label}</span>
                                            {active && <Check className="ml-auto size-3.5 text-primary" />}
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    <div className="settings-row flex-col items-stretch sm:flex-row sm:items-center">
                        <div className="min-w-0 flex-1 space-y-0.5">
                            <p className="settings-row-title">Quick capture shortcut</p>
                            <p className="settings-row-desc">
                                Opens the floating capture window from anywhere on your desktop.
                            </p>
                        </div>
                        <NativeSelect
                            aria-label="Quick capture keyboard shortcut"
                            value={captureShortcut}
                            onChange={(e) => void onUpdateSetting('shortcuts.quickCapture', e.target.value)}
                            className="h-8 w-full text-xs sm:w-56"
                        >
                            <NativeSelectOption value="CommandOrControl+Shift+Space">
                                Ctrl/Cmd + Shift + Space
                            </NativeSelectOption>
                            <NativeSelectOption value="CommandOrControl+Alt+Space">
                                Ctrl/Cmd + Alt + Space
                            </NativeSelectOption>
                            <NativeSelectOption value="CommandOrControl+Shift+K">
                                Ctrl/Cmd + Shift + K
                            </NativeSelectOption>
                            <NativeSelectOption value="Alt+Shift+N">Alt + Shift + N</NativeSelectOption>
                        </NativeSelect>
                    </div>
                </div>
            </section>

            {/* 2. Notifications */}
            <section>
                <div className="flex items-center justify-between pr-0.5">
                    <p className="settings-group-label">Reminders & notifications</p>
                    <span className="mb-1.5 inline-flex items-center gap-1.5 text-[11px] capitalize text-muted-foreground">
                        <span aria-hidden="true" className={cn('size-1.5 rounded-full', permDot)} />
                        Desktop {webPerm}
                    </span>
                </div>
                <div className="settings-group">
                    <div className="settings-row">
                        <div className="min-w-0 flex-1 space-y-0.5">
                            <p className="settings-row-title">In-app alert toasts</p>
                            <p className="settings-row-desc">
                                Show interactive cards with Open and Snooze actions inside DevLedger.
                            </p>
                        </div>
                        <Switch
                            checked={inAppEnabled}
                            onCheckedChange={(checked) =>
                                void onUpdateSetting('notifications.inApp', checked)
                            }
                            aria-label="In-app reminder alerts"
                        />
                    </div>

                    <div className="settings-row">
                        <div className="min-w-0 flex-1 space-y-0.5">
                            <p className="settings-row-title">Web & desktop notifications</p>
                            <p className="settings-row-desc">
                                Allow system alert banners when scheduled reminders become due.
                            </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                            {webPerm !== 'granted' && webPerm !== 'unsupported' && (
                                <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-8 px-2.5 text-xs"
                                    onClick={() => void requestWebNotificationPermission().then(setWebPerm)}
                                >
                                    Allow web alerts
                                </Button>
                            )}
                            <Switch
                                checked={webPushEnabled}
                                onCheckedChange={(checked) =>
                                    void onUpdateSetting('notifications.webPush', checked)
                                }
                                aria-label="Web and desktop reminder notifications"
                            />
                        </div>
                    </div>

                    <div className="settings-row">
                        <div className="min-w-0 flex-1 space-y-0.5">
                            <p className="settings-row-title">Verify delivery</p>
                            <p className="settings-row-desc">
                                Trigger a sample reminder to confirm alert sound and placement.
                            </p>
                        </div>
                        <Button
                            size="sm"
                            variant="outline"
                            className="h-8 gap-1.5 px-3 text-xs"
                            disabled={saving}
                            onClick={() => {
                                onSavingChange(true);
                                void (async () => {
                                    if (typeof window.devLedger?.notifications?.sendTest !== 'function') {
                                        throw new Error(
                                            'Notification bridge is unavailable. Restart DevLedger to reload the desktop preload.',
                                        );
                                    }
                                    const perm = webPushEnabled
                                        ? await requestWebNotificationPermission()
                                        : webPerm;
                                    setWebPerm(perm);
                                    const item = await window.devLedger.notifications.sendTest();
                                    dispatchRendererNotifications(
                                        { notifications: [item], nativeShown: false },
                                        () => undefined,
                                        { allowWebPush: webPushEnabled, alwaysWebPush: true },
                                    );
                                    onMessage('Test reminder notification sent.');
                                })()
                                    .catch((e) =>
                                        onError(friendlyError(e, 'Could not send test notification.')),
                                    )
                                    .finally(() => onSavingChange(false));
                            }}
                        >
                            <BellRing className="size-3.5" aria-hidden="true" />
                            Send test notification
                        </Button>
                    </div>
                </div>
            </section>

            {/* 3. Workspace Data & About */}
            <section>
                <p className="settings-group-label">Local workspace</p>
                <div className="settings-group">
                    <div className="settings-row">
                        <DevLedgerLogo subtitle="Local-first engineering workspace" />
                        <span className="font-mono text-xs text-muted-foreground tabular-nums">
                            v{metadata?.version ?? '—'}
                        </span>
                    </div>

                    <div className="settings-row flex-col items-stretch sm:flex-row sm:items-center">
                        <div className="min-w-0 flex-1 space-y-1">
                            <p className="settings-row-title">Data directory</p>
                            <code className="block break-all font-mono text-[11px] text-muted-foreground">
                                {metadata?.dataDirectory ?? 'Loading…'}
                            </code>
                        </div>
                        <Button
                            size="sm"
                            variant="outline"
                            className="h-8 shrink-0 gap-1.5 px-3 text-xs"
                            disabled={!metadata}
                            onClick={() => {
                                if (metadata)
                                    void navigator.clipboard.writeText(metadata.dataDirectory).then(() => {
                                        setCopied(true);
                                        window.setTimeout(() => setCopied(false), 1500);
                                    });
                            }}
                        >
                            {copied ? <Check className="size-3.5" /> : <Clipboard className="size-3.5" />}
                            {copied ? 'Copied' : 'Copy path'}
                        </Button>
                    </div>

                    <div className="grid grid-cols-2 divide-x divide-border/70 border-t border-border/70">
                        <div className="px-4 py-3">
                            <p className="text-[11px] text-muted-foreground">Platform</p>
                            <p className="mt-0.5 text-[13px] font-medium capitalize text-foreground">
                                {metadata?.platform ?? '—'}
                            </p>
                        </div>
                        <div className="px-4 py-3">
                            <p className="text-[11px] text-muted-foreground">Storage engine</p>
                            <p className="mt-0.5 text-[13px] font-medium text-foreground">SQLite + FTS5</p>
                        </div>
                    </div>
                </div>
            </section>
        </div>
    );
}
