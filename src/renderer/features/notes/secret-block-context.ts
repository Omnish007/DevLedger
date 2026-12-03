import { createContext, useContext } from 'react';
import type { SecretBlockKind, SecretBlockSummary, VaultStatus } from '@shared/contracts';

export const SECRET_KIND_LABELS: Record<SecretBlockKind, string> = {
    env: '.env',
    ssh: 'SSH Key',
    token: 'API Token',
    credentials: 'Credentials',
    database: 'Database',
    deployment: 'Deployment',
    generic: 'Secret',
};

export interface SecretBlockVaultContextValue {
    noteId: string;
    vaultStatus: VaultStatus;
    onOpenUnlockModal: () => void;
    onEditSecret: (summary: SecretBlockSummary) => void;
    onSecretMutated?: () => void;
}

export const SecretBlockVaultContext = createContext<SecretBlockVaultContextValue>({
    noteId: '',
    vaultStatus: { configured: false, unlocked: false },
    onOpenUnlockModal: () => undefined,
    onEditSecret: () => undefined,
});

export function useSecretBlockVault(): SecretBlockVaultContextValue {
    return useContext(SecretBlockVaultContext);
}
