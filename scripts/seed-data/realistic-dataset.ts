export interface SeedContact {
    key: string;
    name: string;
    role: string;
    company: string;
    email: string;
    phone: string;
    notes: string;
    customAttributes: Record<string, string>;
}

export interface SeedProject {
    key: string;
    name: string;
    description: string;
    type: 'greenfield' | 'ongoing';
    status: 'active' | 'on_hold' | 'completed' | 'archived';
    createdAt: string;
    updatedAt: string;
    tags: string[];
    contacts: Array<{ contactKey: string; role: string; isPrimary?: boolean }>;
}

export interface SeedNote {
    key: string;
    projectKey: string;
    title: string;
    content: string;
    createdAt: string;
    updatedAt: string;
    tags: string[];
}

export interface SeedTask {
    key: string;
    projectKey: string;
    parentKey?: string;
    title: string;
    description: string;
    status: 'not_started' | 'in_progress' | 'blocked' | 'waiting' | 'completed' | 'cancelled';
    priority: 'low' | 'medium' | 'high' | 'urgent';
    dueDate?: string;
    estimateMinutes?: number;
    createdAt: string;
    updatedAt: string;
    tags: string[];
    dependsOnKeys?: string[];
    blocker?: {
        reason: string;
        waitingContactKey?: string;
        followUpAt?: string;
        resolvedAt?: string;
        resolutionNote?: string;
    };
    timeEntries: Array<{
        startedAt: string;
        durationMinutes: number;
        note: string;
    }>;
}

export interface SeedDocument {
    key: string;
    projectKey: string;
    title: string;
    fileName: string;
    extension: string;
    mediaType: string;
    content: string;
    createdAt: string;
    updatedAt: string;
    tags: string[];
}

export interface SeedLink {
    sourceType: 'note' | 'task' | 'document' | 'project';
    sourceKey: string;
    targetType: 'note' | 'task' | 'document' | 'project';
    targetKey: string;
    relationship: string;
}

export interface SeedReminder {
    entityType: 'task' | 'note' | 'project';
    entityKey: string;
    dueAt: string;
    message: string;
    status: 'pending' | 'delivered';
}

export const SEED_TAGS: Array<{ name: string; color: string }> = [
    { name: 'architecture', color: 'blue' },
    { name: 'meeting', color: 'violet' },
    { name: 'decision', color: 'blue' },
    { name: 'incident', color: 'red' },
    { name: 'postmortem', color: 'amber' },
    { name: 'security', color: 'amber' },
    { name: 'performance', color: 'green' },
    { name: 'migration', color: 'blue' },
    { name: 'compliance', color: 'neutral' },
    { name: 'cost-optimization', color: 'green' },
    { name: 'tech-debt', color: 'neutral' },
    { name: 'blocked', color: 'red' },
];

export const SEED_CONTACTS: SeedContact[] = [
    {
        key: 'priya',
        name: 'Priya Nair',
        role: 'Staff Backend Engineer',
        company: 'Acme Cloud Systems',
        email: 'priya.nair@acmecloud.dev',
        phone: '+1-415-555-0142',
        notes: 'Tech lead for AetherPay ledger and idempotency guarantees. Prefers async RFC reviews before Tuesday syncs.',
        customAttributes: {
            slack: '@priya',
            timezone: 'America/Los_Angeles',
            github: 'pnair-sys',
            oncall: 'payments-primary',
        },
    },
    {
        key: 'marcus',
        name: 'Marcus Vance',
        role: 'Principal Security Architect',
        company: 'Acme Cloud Systems',
        email: 'm.vance@acmecloud.dev',
        phone: '+1-415-555-0188',
        notes: 'Owns SOC2 Type II controls, HSM key rotation, SAML2/OIDC threat modeling, and PCI-DSS scope audits.',
        customAttributes: {
            slack: '@mvance',
            timezone: 'America/New_York',
            github: 'mvance-sec',
            oncall: 'sec-escalation',
        },
    },
    {
        key: 'elena',
        name: 'Elena Rostova',
        role: 'Staff SRE & Observability Lead',
        company: 'Acme Cloud Systems',
        email: 'elena.r@acmecloud.dev',
        phone: '+1-206-555-0193',
        notes: 'Maintains ClickHouse telemetry cluster, OpenTelemetry collectors, and Firecracker CI runner fleet.',
        customAttributes: {
            slack: '@elena',
            timezone: 'America/Los_Angeles',
            github: 'erostova-sre',
            oncall: 'infra-primary',
        },
    },
    {
        key: 'david',
        name: 'David Chen',
        role: 'Senior Product Manager',
        company: 'Acme Cloud Systems',
        email: 'david.chen@acmecloud.dev',
        phone: '+1-415-555-0117',
        notes: 'PM for Payments, Merchant Onboarding, and Retail POS pilot. Drives Q4 enterprise SLA commitments.',
        customAttributes: { slack: '@dchen', timezone: 'America/Los_Angeles', jira_board: 'PAY-CORE' },
    },
    {
        key: 'sarah',
        name: 'Sarah Jenkins',
        role: 'VP of Engineering',
        company: 'Acme Cloud Systems',
        email: 's.jenkins@acmecloud.dev',
        phone: '+1-650-555-0104',
        notes: 'Executive sponsor for Nimbus Lakehouse cost reduction and Pulse legacy portal sunset.',
        customAttributes: { slack: '@sjenkins', timezone: 'America/Los_Angeles' },
    },
    {
        key: 'tomas',
        name: 'Tomas Lindqvist',
        role: 'Staff Data Engineer',
        company: 'Acme Cloud Systems',
        email: 'tomas.l@acmecloud.dev',
        phone: '+1-512-555-0165',
        notes: 'Led Apache Iceberg + Trino migration from Redshift. Expert in Debezium CDC and Z-order compaction.',
        customAttributes: { slack: '@tomas', timezone: 'Europe/Stockholm', github: 'tlindqvist' },
    },
    {
        key: 'amara',
        name: 'Amara Okafor',
        role: 'Mobile Engineering Lead',
        company: 'Acme Cloud Systems',
        email: 'amara.o@acmecloud.dev',
        phone: '+1-512-555-0179',
        notes: 'Built Helios React Native POS offline SQLite CRDT engine and Bluetooth ESC/POS thermal printer bridge.',
        customAttributes: { slack: '@amara', timezone: 'America/Chicago', github: 'aokafor-mobile' },
    },
    {
        key: 'lucas',
        name: 'Lucas Meyer',
        role: 'Solutions Architect (Adyen)',
        company: 'Adyen NV',
        email: 'lucas.meyer@adyen-partner.example',
        phone: '+31-20-555-0133',
        notes: 'External integration contact for Adyen 3DS2 fallback, settlement batch webhooks, and SEPA Instant.',
        customAttributes: { timezone: 'Europe/Amsterdam', portal: 'Adyen Partner Sandbox' },
    },
    {
        key: 'hana',
        name: 'Hana Takahashi',
        role: 'QA & Release Engineering Lead',
        company: 'Acme Cloud Systems',
        email: 'hana.t@acmecloud.dev',
        phone: '+1-206-555-0151',
        notes: 'Owns Playwright E2E regression suite, chaos fault injection tests, and flaky test quarantine.',
        customAttributes: { slack: '@hana', timezone: 'America/Los_Angeles', github: 'htakahashi-qa' },
    },
    {
        key: 'rachel',
        name: 'Rachel Morales',
        role: 'FinOps & Tax Compliance Lead',
        company: 'Acme Cloud Systems',
        email: 'rachel.m@acmecloud.dev',
        phone: '+1-312-555-0122',
        notes: 'Approves state sales tax rate tables for Helios POS and multi-currency FX rounding rules.',
        customAttributes: { slack: '@rmorales', timezone: 'America/Chicago' },
    },
];

export const SEED_PROJECTS: SeedProject[] = [
    {
        key: 'aetherpay',
        name: 'AetherPay Gateway',
        description:
            'Multi-currency payment orchestration engine, double-entry ledger, and idempotent webhook processor built with Go, PostgreSQL 16, Redis, and Kafka.',
        type: 'greenfield',
        status: 'active',
        createdAt: '2024-11-18T09:00:00.000Z',
        updatedAt: '2026-11-30T17:45:00.000Z',
        tags: ['architecture', 'performance', 'security'],
        contacts: [
            { contactKey: 'priya', role: 'Tech Lead', isPrimary: true },
            { contactKey: 'david', role: 'Product Manager' },
            { contactKey: 'marcus', role: 'Security Reviewer' },
            { contactKey: 'lucas', role: 'External Vendor' },
        ],
    },
    {
        key: 'kestrel',
        name: 'Kestrel Observability',
        description:
            'Unified OpenTelemetry trace/metric ingestion pipeline backed by ClickHouse, tail-based sampling, and automated SLO burn-rate alerting.',
        type: 'ongoing',
        status: 'active',
        createdAt: '2024-11-22T10:30:00.000Z',
        updatedAt: '2026-11-28T14:20:00.000Z',
        tags: ['performance', 'incident', 'cost-optimization'],
        contacts: [
            { contactKey: 'elena', role: 'Infrastructure Lead', isPrimary: true },
            { contactKey: 'priya', role: 'Stakeholder' },
            { contactKey: 'hana', role: 'SLO Verifier' },
        ],
    },
    {
        key: 'vanguard',
        name: 'Vanguard Auth & SSO',
        description:
            'Zero-trust identity broker supporting SAML 2.0, OIDC, WebAuthn hardware passkeys, SCIM 2.0 directory sync, and fine-grained RBAC.',
        type: 'greenfield',
        status: 'active',
        createdAt: '2024-11-25T08:45:00.000Z',
        updatedAt: '2026-11-25T16:10:00.000Z',
        tags: ['security', 'compliance', 'architecture'],
        contacts: [
            { contactKey: 'marcus', role: 'Security Lead', isPrimary: true },
            { contactKey: 'sarah', role: 'Sponsor' },
            { contactKey: 'hana', role: 'Security QA' },
        ],
    },
    {
        key: 'helios',
        name: 'Helios Mobile POS',
        description:
            'Offline-first React Native point-of-sale terminal with local SQLite CRDT sync and Bluetooth ESC/POS thermal receipt printing for retail pop-ups.',
        type: 'greenfield',
        status: 'on_hold',
        createdAt: '2024-12-02T11:00:00.000Z',
        updatedAt: '2026-11-20T15:30:00.000Z',
        tags: ['architecture', 'blocked', 'meeting'],
        contacts: [
            { contactKey: 'amara', role: 'Mobile Lead', isPrimary: true },
            { contactKey: 'david', role: 'Product Manager' },
            { contactKey: 'rachel', role: 'Tax Compliance' },
        ],
    },
    {
        key: 'nimbus',
        name: 'Nimbus Data Lakehouse',
        description:
            'Apache Iceberg + Trino analytics lakehouse with Debezium Postgres CDC replacing legacy nightly Amazon Redshift ETL pipelines.',
        type: 'ongoing',
        status: 'completed',
        createdAt: '2024-11-19T09:15:00.000Z',
        updatedAt: '2026-11-18T18:00:00.000Z',
        tags: ['migration', 'cost-optimization', 'performance'],
        contacts: [
            { contactKey: 'tomas', role: 'Data Lead', isPrimary: true },
            { contactKey: 'sarah', role: 'Executive Sponsor' },
            { contactKey: 'elena', role: 'Platform SRE' },
        ],
    },
    {
        key: 'sentinel',
        name: 'Sentinel CI/CD Runner',
        description:
            'Ephemeral Firecracker microVM build runners on bare-metal NVMe nodes with Bazel/Turbo remote caching and Sigstore Cosign artifact attestation.',
        type: 'ongoing',
        status: 'active',
        createdAt: '2024-11-28T13:00:00.000Z',
        updatedAt: '2026-11-29T11:50:00.000Z',
        tags: ['performance', 'security', 'tech-debt'],
        contacts: [
            { contactKey: 'elena', role: 'Runner Maintainer', isPrimary: true },
            { contactKey: 'hana', role: 'CI/CD Lead' },
            { contactKey: 'marcus', role: 'Supply Chain Sec' },
        ],
    },
    {
        key: 'pulse',
        name: 'Pulse Customer Portal',
        description:
            'Legacy React/Node self-service billing and invoice download portal. Successfully sunset and migrated into AetherPay and Vanguard.',
        type: 'greenfield',
        status: 'archived',
        createdAt: '2024-11-15T09:00:00.000Z',
        updatedAt: '2026-11-10T17:00:00.000Z',
        tags: ['migration', 'tech-debt', 'compliance'],
        contacts: [
            { contactKey: 'david', role: 'Owner', isPrimary: true },
            { contactKey: 'sarah', role: 'Sponsor' },
        ],
    },
];
