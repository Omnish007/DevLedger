import { useEffect, useState } from 'react';
import {
    Activity,
    AlertTriangle,
    CheckCircle2,
    FileText,
    HardDriveDownload,
    Plug,
    ShieldCheck,
    SlidersHorizontal,
    Sparkles,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
    AppMetadata,
    BackupCreationResult,
    OllamaStatus,
    SemanticIndexReport,
    SemanticVectorStats,
    VaultStatus,
    WorkspaceNavigationTarget,
} from '@shared/contracts';
import { PageHeader } from '@/components/shared/PageHeader';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { friendlyError } from '@/lib/utils';
import { SettingsAiTab } from './SettingsAiTab';
import { SettingsBackupTab } from './SettingsBackupTab';
import { SettingsGeneralTab } from './SettingsGeneralTab';
import { SettingsMcpTab } from './SettingsMcpTab';
import { SettingsSystemTab } from './SettingsSystemTab';
import { SettingsTemplatesTab } from './SettingsTemplatesTab';
import { SettingsVaultTab } from './SettingsVaultTab';

type SectionId = 'general' | 'templates' | 'vault' | 'backups' | 'mcp' | 'ai' | 'system';

type Props = {
    initialSection?: SectionId | undefined;
    focusApprovalId?: string | undefined;
    onNavigateTarget?: ((target: WorkspaceNavigationTarget) => void) | undefined;
    metadata: AppMetadata | null;
    settings: Record<string, unknown>;
    vaultStatus: VaultStatus;
    onSettingChange: (key: string, value: unknown) => Promise<void>;
    onVaultSetup: (passphrase: string) => Promise<string>;
    onVaultUnlock: (secret: string, recovery?: boolean) => Promise<void>;
    onVaultLock: () => Promise<void>;
    onVaultChangePassphrase: (passphrase: string) => Promise<void>;
    onConfigureVaultDeviceUnlock: (enabled: boolean) => Promise<void>;
    onCreateBackup: (passphrase: string) => Promise<BackupCreationResult | null>;
    onRestoreBackup: (secret: string, recovery?: boolean) => Promise<string | null>;
    onActivateRestoreCopy: (path: string) => Promise<{ staged: boolean; restartRequired: boolean }>;
    onGetRestoreActivationStatus: () => Promise<boolean>;
    onRollbackRestoreActivation: () => Promise<void>;
    onCommitRestoreActivation: () => Promise<void>;
    onChooseExternalBackupDestination: () => Promise<{ directory: string; sameVolume: boolean } | null>;
    onClearExternalBackupDestination: () => Promise<void>;
    onChooseOfflineBackupDestination: () => Promise<{ directory: string; sameVolume: boolean } | null>;
    onClearOfflineBackupDestination: () => Promise<void>;
    onCheckOllama: () => Promise<OllamaStatus>;
    onIndexSemantic: () => Promise<SemanticIndexReport>;
    onSyncSemantic: () => Promise<{ syncedSources: number; syncedChunks: number }>;
    onGetSemanticStats: () => Promise<SemanticVectorStats>;
    onClearSemanticIndex: () => Promise<{ deletedChunks: number }>;
    onClearSummaryCache: () => Promise<{ deletedSummaries: number }>;
};

const SETTINGS_CATEGORIES: Array<[SectionId, string, typeof SlidersHorizontal]> = [
    ['general', 'General', SlidersHorizontal],
    ['templates', 'Templates', FileText],
    ['vault', 'Vault & Privacy', ShieldCheck],
    ['backups', 'Backups & Restore', HardDriveDownload],
    ['mcp', 'AI & MCP', Plug],
    ['ai', 'Offline AI (Optional)', Sparkles],
    ['system', 'Health & Activity', Activity],
];

export function SettingsPage(props: Props) {
    const { initialSection, onCheckOllama, onSettingChange } = props;
    const [section, setSection] = useState<SectionId>(initialSection ?? 'general');
    const [error, setError] = useState('');
    const [message, setMessage] = useState('');
    const [saving, setSaving] = useState(false);
    const [ollamaStatus, setOllamaStatus] = useState<OllamaStatus | null>(null);

    useEffect(() => {
        if (initialSection) setSection(initialSection);
    }, [initialSection]);

    useEffect(() => {
        if (section !== 'ai' || ollamaStatus) return;
        let active = true;
        void onCheckOllama()
            .then((status) => {
                if (active) setOllamaStatus(status);
            })
            .catch(() => undefined);
        return () => {
            active = false;
        };
    }, [section, ollamaStatus, onCheckOllama]);

    async function updateSetting(key: string, value: unknown) {
        setSaving(true);
        setError('');
        try {
            await onSettingChange(key, value);
            toast.success('Setting saved.');
        } catch (e) {
            setError(friendlyError(e, 'Setting could not be saved.'));
        } finally {
            setSaving(false);
        }
    }

    return (
        <div className="workspace-page page-settings mx-auto space-y-6">
            <PageHeader
                title="Settings"
                description="Manage preferences, vault security, backups, and local AI."
            />
            <div className="grid gap-6 md:grid-cols-[224px_minmax(0,1fr)]">
                <nav
                    aria-label="Settings categories"
                    className="flex h-fit flex-wrap gap-0.5 md:flex-col md:flex-nowrap"
                >
                    {SETTINGS_CATEGORIES.map(([id, label, Icon]) => (
                        <button
                            key={id}
                            type="button"
                            aria-current={section === id ? 'page' : undefined}
                            onClick={() => {
                                setSection(id);
                                setError('');
                                setMessage('');
                            }}
                            className={`flex min-h-8 shrink-0 cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${section === id ? 'bg-accent/80 font-medium text-foreground' : 'text-muted-foreground hover:bg-surface-hover/65 hover:text-foreground'}`}
                        >
                            <Icon className="size-3.5 shrink-0 opacity-75" aria-hidden="true" />
                            <span>{label}</span>
                        </button>
                    ))}
                </nav>

                <div className="min-w-0 space-y-5">
                    {error && (
                        <Alert variant="destructive">
                            <AlertTriangle className="size-4" />
                            <AlertDescription>{error}</AlertDescription>
                        </Alert>
                    )}
                    {message && (
                        <Alert variant="success" role="status">
                            <CheckCircle2 className="size-4" />
                            <AlertDescription>{message}</AlertDescription>
                        </Alert>
                    )}

                    {section === 'general' && (
                        <SettingsGeneralTab
                            metadata={props.metadata}
                            settings={props.settings}
                            saving={saving}
                            onUpdateSetting={updateSetting}
                            onSavingChange={setSaving}
                            onMessage={setMessage}
                            onError={setError}
                        />
                    )}
                    {section === 'templates' && <SettingsTemplatesTab />}
                    {section === 'vault' && (
                        <SettingsVaultTab
                            settings={props.settings}
                            vaultStatus={props.vaultStatus}
                            onSettingChange={props.onSettingChange}
                            onVaultSetup={props.onVaultSetup}
                            onVaultUnlock={props.onVaultUnlock}
                            onVaultLock={props.onVaultLock}
                            onVaultChangePassphrase={props.onVaultChangePassphrase}
                            onConfigureVaultDeviceUnlock={props.onConfigureVaultDeviceUnlock}
                        />
                    )}
                    {section === 'backups' && (
                        <SettingsBackupTab
                            settings={props.settings}
                            onSettingChange={props.onSettingChange}
                            onCreateBackup={props.onCreateBackup}
                            onRestoreBackup={props.onRestoreBackup}
                            onActivateRestoreCopy={props.onActivateRestoreCopy}
                            onGetRestoreActivationStatus={props.onGetRestoreActivationStatus}
                            onRollbackRestoreActivation={props.onRollbackRestoreActivation}
                            onCommitRestoreActivation={props.onCommitRestoreActivation}
                            onChooseExternalBackupDestination={props.onChooseExternalBackupDestination}
                            onClearExternalBackupDestination={props.onClearExternalBackupDestination}
                            onChooseOfflineBackupDestination={props.onChooseOfflineBackupDestination}
                            onClearOfflineBackupDestination={props.onClearOfflineBackupDestination}
                        />
                    )}
                    {section === 'mcp' && (
                        <SettingsMcpTab
                            focusApprovalId={props.focusApprovalId}
                            onNavigateTarget={props.onNavigateTarget}
                            onMessage={setMessage}
                            onError={setError}
                        />
                    )}
                    {section === 'ai' && (
                        <SettingsAiTab
                            settings={props.settings}
                            ollamaStatus={ollamaStatus}
                            saving={saving}
                            onOllamaStatusChange={setOllamaStatus}
                            onCheckOllama={props.onCheckOllama}
                            onIndexSemantic={props.onIndexSemantic}
                            onSyncSemantic={props.onSyncSemantic}
                            onGetSemanticStats={props.onGetSemanticStats}
                            onClearSemanticIndex={props.onClearSemanticIndex}
                            onClearSummaryCache={props.onClearSummaryCache}
                            onUpdateSetting={updateSetting}
                            onSavingChange={setSaving}
                            onMessage={setMessage}
                            onError={setError}
                        />
                    )}
                    {section === 'system' && <SettingsSystemTab />}
                </div>
            </div>
        </div>
    );
}
