import { createElement } from 'react';
import { toast } from 'sonner';
import type {
    EntityType,
    NotificationDeliveryPayload,
    NotificationRecord,
    WorkspaceNavigationTarget,
} from '@shared/contracts';
import {
    isMcpApprovalNotification,
    isMcpDeniedRetryNotification,
    isMcpNotification,
} from '@domain/mcp-approval-notification';
import { McpApprovalToast } from '@/components/shared/McpApprovalToast';
import { targetFromRecord } from './navigation';

export const NOTIFICATION_UPDATED_EVENT = 'devledger:notifications-updated';
const NAVIGABLE_ENTITIES = new Set<string>(['project', 'note', 'task', 'document', 'contact']);
const shownToastIds = new Set<string>();
const shownPushIds = new Set<string>();

function rememberBounded(set: Set<string>, id: string): boolean {
    if (set.has(id)) return false;
    set.add(id);
    if (set.size > 300) {
        const oldest = set.values().next().value;
        if (oldest) set.delete(oldest);
    }
    return true;
}

export function emitNotificationsUpdated(): void {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(NOTIFICATION_UPDATED_EVENT));
}

export type WebPushPermission = 'granted' | 'denied' | 'default' | 'unsupported';

export function getWebNotificationPermission(): WebPushPermission {
    if (typeof window === 'undefined' || typeof Notification === 'undefined') return 'unsupported';
    return Notification.permission;
}

export async function requestWebNotificationPermission(): Promise<WebPushPermission> {
    if (typeof window === 'undefined' || typeof Notification === 'undefined') return 'unsupported';
    try {
        const permission = await Notification.requestPermission();
        return permission;
    } catch {
        return Notification.permission;
    }
}

function resolveNotificationAssetUrl(asset: string): string | undefined {
    if (typeof window === 'undefined' || !window.location?.href) return undefined;
    try {
        return new URL(asset, window.location.href).href;
    } catch {
        return undefined;
    }
}

function resolveNotificationTarget(item: NotificationRecord): {
    target: WorkspaceNavigationTarget;
    label: string;
} | null {
    if (isMcpDeniedRetryNotification(item) || isMcpApprovalNotification(item)) {
        return {
            target: {
                view: 'settings',
                settingsSection: 'mcp',
                ...(item.entityId ? { recordId: item.entityId } : {}),
            },
            label: isMcpDeniedRetryNotification(item) ? 'Open decision' : 'Review request',
        };
    }
    if (item.entityId && NAVIGABLE_ENTITIES.has(item.entityType)) {
        return {
            target: targetFromRecord(item.entityType as EntityType, item.entityId),
            label: `Open ${item.entityType}`,
        };
    }
    return null;
}

function showBrowserPush(
    item: NotificationRecord,
    onNavigateTarget: (target: WorkspaceNavigationTarget) => void,
): void {
    if (
        typeof window === 'undefined' ||
        typeof Notification === 'undefined' ||
        Notification.permission !== 'granted'
    )
        return;
    try {
        const icon = resolveNotificationAssetUrl('./android-chrome-192x192.png');
        const badge = resolveNotificationAssetUrl('./favicon-32x32.png');
        const push = new Notification(item.title, {
            body: item.body,
            ...(icon ? { icon } : {}),
            ...(badge ? { badge } : {}),
            tag: `devledger:${item.id}`,
        });
        push.onclick = () => {
            window.focus();
            const resolved = resolveNotificationTarget(item);
            if (resolved) {
                if (typeof window.devLedger?.notifications?.markRead === 'function') {
                    void window.devLedger.notifications
                        .markRead(item.id)
                        .then(emitNotificationsUpdated)
                        .catch(() => undefined);
                }
                onNavigateTarget(resolved.target);
            }
            push.close();
        };
    } catch {
        /* Chromium environment without Notification constructor support. */
    }
}

export function dispatchRendererNotifications(
    payload: NotificationDeliveryPayload,
    onNavigateTarget: (target: WorkspaceNavigationTarget) => void,
    options: { allowInApp?: boolean; allowWebPush?: boolean; alwaysWebPush?: boolean } = {},
): void {
    const { allowInApp = true, allowWebPush = true, alwaysWebPush = false } = options;
    if (!payload.notifications.length) return;
    emitNotificationsUpdated();

    for (const item of payload.notifications) {
        if (allowInApp && rememberBounded(shownToastIds, item.id)) {
            const resolved = resolveNotificationTarget(item);
            if (isMcpNotification(item)) {
                const toastId = `notif-${item.id}`;
                toast.custom(
                    (id) =>
                        createElement(McpApprovalToast, {
                            title: item.title,
                            body: item.body,
                            onDismiss: () => toast.dismiss(id),
                            onReview: () => {
                                toast.dismiss(id);
                                if (typeof window.devLedger?.notifications?.markRead === 'function') {
                                    void window.devLedger.notifications
                                        .markRead(item.id)
                                        .then(emitNotificationsUpdated)
                                        .catch(() => undefined);
                                }
                                onNavigateTarget(
                                    resolved?.target ?? { view: 'settings', settingsSection: 'mcp' },
                                );
                            },
                        }),
                    {
                        id: toastId,
                        duration: 18_000,
                        unstyled: true,
                        className: 'bg-transparent! border-0! p-0! shadow-none!',
                    },
                );
            } else {
                toast.info(item.title, {
                    id: `notif-${item.id}`,
                    description: item.body,
                    duration: 12_000,
                    action: resolved
                        ? {
                              label: resolved.label,
                              onClick: () => {
                                  if (typeof window.devLedger?.notifications?.markRead === 'function') {
                                      void window.devLedger.notifications
                                          .markRead(item.id)
                                          .then(emitNotificationsUpdated)
                                          .catch(() => undefined);
                                  }
                                  onNavigateTarget(resolved.target);
                              },
                          }
                        : undefined,
                    cancel:
                        item.kind === 'reminder' && item.reminderId
                            ? {
                                  label: 'Snooze 15m',
                                  onClick: () => {
                                      if (typeof window.devLedger?.notifications?.snooze === 'function') {
                                          void window.devLedger.notifications
                                              .snooze(item.id, 15)
                                              .then(emitNotificationsUpdated)
                                              .catch(() => undefined);
                                      }
                                  },
                              }
                            : undefined,
                });
            }
        }

        if (
            allowWebPush &&
            (!payload.nativeShown || alwaysWebPush) &&
            rememberBounded(shownPushIds, item.id)
        ) {
            showBrowserPush(item, onNavigateTarget);
        }
    }
}
