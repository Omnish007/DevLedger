import { BrowserWindow, Notification } from 'electron';
import { resolveAppIconPath } from './app-icon.js';
import {
    isMcpApprovalNotification,
    isMcpDeniedRetryNotification,
} from '../domain/mcp-approval-notification.js';
import type { InboxNotification } from './services/notification-inbox.js';

const entityRouteMap: Record<string, 'projects' | 'notes' | 'tasks' | 'documents' | 'contacts'> = {
    project: 'projects',
    note: 'notes',
    task: 'tasks',
    document: 'documents',
    contact: 'contacts',
};

export function dispatchDeliveredNotifications(
    items: InboxNotification[],
    openMainWindow: () => BrowserWindow,
    isShuttingDown: () => boolean,
    options: { allowNative?: boolean } = {},
): boolean {
    if (!items.length || isShuttingDown()) return false;
    const allowNative = options.allowNative ?? true;
    let nativeShown = false;
    if (allowNative && Notification.isSupported()) {
        nativeShown = true;
        const iconPath = resolveAppIconPath();
        const batch = items.slice(0, 3);
        for (const item of batch) {
            const toastNotification = new Notification({
                title: item.title || 'DevLedger Reminder',
                body: item.body || 'Reminder is due.',
                ...(iconPath ? { icon: iconPath } : {}),
                silent: false,
            });
            toastNotification.on('click', () => {
                const win = openMainWindow();
                const isApproval = isMcpApprovalNotification(item);
                const isDeniedRetry = isMcpDeniedRetryNotification(item);
                const view = entityRouteMap[item.entityType];
                const target =
                    isApproval || isDeniedRetry
                        ? {
                              view: 'settings' as const,
                              settingsSection: 'mcp' as const,
                              ...(item.entityId ? { recordId: item.entityId } : {}),
                          }
                        : view && item.entityId
                          ? { view, recordId: item.entityId }
                          : null;
                if (target) {
                    const sendTarget = () => {
                        if (!win.isDestroyed()) {
                            win.webContents.send('notifications:open-target', target);
                        }
                    };
                    if (win.webContents.isLoading()) win.webContents.once('did-finish-load', sendTarget);
                    else sendTarget();
                }
            });
            toastNotification.on('failed', () => {
                if (isShuttingDown()) return;
                for (const win of BrowserWindow.getAllWindows()) {
                    if (!win.isDestroyed() && !win.webContents.isLoading()) {
                        win.webContents.send('notifications:delivered', {
                            notifications: [item],
                            nativeShown: false,
                        });
                    }
                }
            });
            toastNotification.show();
        }
        if (items.length > 3) {
            const overflow = new Notification({
                title: 'DevLedger',
                body: `${items.length - 3} more reminder${items.length - 3 === 1 ? '' : 's'} added to your inbox.`,
                ...(iconPath ? { icon: iconPath } : {}),
                silent: true,
            });
            overflow.on('click', () => {
                openMainWindow();
            });
            overflow.show();
        }
    }
    const payload = { notifications: items, nativeShown };
    for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed() && !win.webContents.isLoading()) {
            win.webContents.send('notifications:delivered', payload);
        }
    }
    return nativeShown;
}
