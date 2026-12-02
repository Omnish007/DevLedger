import type { SeedDocument, SeedLink, SeedReminder, SeedTask } from './realistic-dataset.ts';

export const SEED_TASKS: SeedTask[] = [
    // --- AetherPay Gateway ---
    {
        key: 'task-aether-idempotency',
        projectKey: 'aetherpay',
        title: 'Implement Postgres + Redis dual-layer idempotency middleware',
        description:
            'Enforce 24-hour idempotency keys on POST /v1/payments and POST /v1/refunds using transactional Postgres inserts backed by a 15-minute Redis fast-path cache.',
        status: 'completed',
        priority: 'high',
        dueDate: '2025-03-01',
        estimateMinutes: 960,
        createdAt: '2025-02-19T09:00:00.000Z',
        updatedAt: '2025-02-28T17:30:00.000Z',
        tags: ['architecture', 'performance'],
        timeEntries: [
            {
                startedAt: '2025-02-19T10:00:00.000Z',
                durationMinutes: 210,
                note: 'Designed idempotency_keys daily partitioned schema and Go middleware interface',
            },
            {
                startedAt: '2025-02-24T13:30:00.000Z',
                durationMinutes: 240,
                note: 'Implemented Redis L1 cache + Postgres fallback on cache miss',
            },
            {
                startedAt: '2025-02-27T09:15:00.000Z',
                durationMinutes: 180,
                note: 'Added concurrent duplicate request integration tests with goroutine barriers',
            },
        ],
    },
    {
        key: 'task-aether-dlq-replay',
        projectKey: 'aetherpay',
        title: 'Build Kafka webhook DLQ replay CLI and per-merchant circuit breaker',
        description:
            'Prevent slow merchant endpoints from exhausting outbound webhook workers. Add token-bucket circuit breaker (10 timeouts -> open for 5m) and CLI to replay DLQ partitions by merchant_id and time window.',
        status: 'completed',
        priority: 'urgent',
        dueDate: '2025-12-05',
        estimateMinutes: 720,
        createdAt: '2025-11-20T09:00:00.000Z',
        updatedAt: '2025-12-03T18:15:00.000Z',
        tags: ['incident', 'performance'],
        timeEntries: [
            {
                startedAt: '2025-11-21T09:30:00.000Z',
                durationMinutes: 195,
                note: 'Implemented per-merchant circuit breaker in webhook-dispatcher',
            },
            {
                startedAt: '2025-11-26T14:00:00.000Z',
                durationMinutes: 225,
                note: 'Built aether-dlq replay CLI with dry-run and rate-limit flags',
            },
        ],
    },
    {
        key: 'task-aether-adyen-3ds2',
        projectKey: 'aetherpay',
        title: 'Adyen 3DS2 challenge fallback and SEPA Instant webhook handler',
        description:
            'Persist encrypted paymentData in Redis during RedirectShopper 3DS2 challenge and handle out-of-order SEPA Instant SETTLED webhooks idempotently.',
        status: 'in_progress',
        priority: 'high',
        dueDate: '2026-12-18',
        estimateMinutes: 840,
        createdAt: '2026-03-12T10:00:00.000Z',
        updatedAt: '2026-11-29T16:40:00.000Z',
        tags: ['architecture'],
        timeEntries: [
            {
                startedAt: '2026-03-15T11:00:00.000Z',
                durationMinutes: 180,
                note: 'Mapped Adyen RedirectShopper payload to internal ChallengeState',
            },
            {
                startedAt: '2026-11-20T14:30:00.000Z',
                durationMinutes: 165,
                note: 'Implemented idempotent SETTLED state transition in ledger consumer',
            },
        ],
    },
    {
        key: 'task-aether-hmac-rotation',
        projectKey: 'aetherpay',
        title: 'Automate 90-day webhook HMAC-SHA256 signing secret rotation via Vault',
        description:
            'Support dual-key verification window (active + previous secret for 24h) during automated Vault KV v2 rotation for PCI-DSS v4.0 compliance.',
        status: 'blocked',
        priority: 'high',
        dueDate: '2026-12-10',
        estimateMinutes: 480,
        createdAt: '2026-06-10T09:30:00.000Z',
        updatedAt: '2026-11-28T11:00:00.000Z',
        tags: ['security', 'compliance', 'blocked'],
        blocker: {
            reason: 'Waiting on Vault KV v2 AppRole policy approval from Security Architecture for automated secret rotation.',
            waitingContactKey: 'marcus',
            followUpAt: '2026-12-05T10:00:00.000Z',
        },
        timeEntries: [
            {
                startedAt: '2026-06-14T10:00:00.000Z',
                durationMinutes: 150,
                note: 'Added dual-signature header X-Aether-Signature-V2 verification support',
            },
        ],
    },
    {
        key: 'task-aether-fx-rounding',
        projectKey: 'aetherpay',
        title: 'Multi-currency JPY/KWD minor-unit rounding audit',
        description:
            'Verify zero-decimal (JPY, KRW) and three-decimal (KWD, BHD) currencies use banker rounding consistently across settlement batches and invoice PDFs.',
        status: 'completed',
        priority: 'medium',
        dueDate: '2026-05-15',
        estimateMinutes: 360,
        createdAt: '2026-04-20T09:00:00.000Z',
        updatedAt: '2026-05-12T15:20:00.000Z',
        tags: ['compliance'],
        timeEntries: [
            {
                startedAt: '2026-05-02T11:00:00.000Z',
                durationMinutes: 190,
                note: 'Audited currency_scale lookup table against ISO 4217',
            },
        ],
    },

    // --- Kestrel Observability ---
    {
        key: 'task-kestrel-clickhouse-s3',
        projectKey: 'kestrel',
        title: 'Configure ClickHouse S3 tiered storage policy and 30-day TTL',
        description:
            'Move otel_traces partitions older than 7 days from NVMe EBS to S3 cold tier with ZSTD(3) compression and drop after 30 days.',
        status: 'completed',
        priority: 'high',
        dueDate: '2025-04-25',
        estimateMinutes: 600,
        createdAt: '2025-04-10T09:00:00.000Z',
        updatedAt: '2025-04-24T17:00:00.000Z',
        tags: ['cost-optimization', 'performance'],
        timeEntries: [
            {
                startedAt: '2025-04-14T10:00:00.000Z',
                durationMinutes: 240,
                note: 'Configured storage_configuration XML and IAM role for S3 bucket',
            },
            {
                startedAt: '2025-04-21T13:00:00.000Z',
                durationMinutes: 180,
                note: 'Validated cold-tier trace lookup latency (<400ms P95)',
            },
        ],
    },
    {
        key: 'task-kestrel-cardinality-guard',
        projectKey: 'kestrel',
        title: 'Add OTel collector attribute drop-list for high-cardinality metric labels',
        description:
            'Strip request_id, trace_id, and user_id from Prometheus metric pipelines to prevent VictoriaMetrics OOMs.',
        status: 'completed',
        priority: 'urgent',
        dueDate: '2025-09-08',
        estimateMinutes: 300,
        createdAt: '2025-09-04T09:00:00.000Z',
        updatedAt: '2025-09-06T16:30:00.000Z',
        tags: ['incident', 'performance'],
        timeEntries: [
            {
                startedAt: '2025-09-05T09:30:00.000Z',
                durationMinutes: 150,
                note: 'Updated otel-collector-config.yaml and added CI lint rule for metric labels',
            },
        ],
    },
    {
        key: 'task-kestrel-ebpf-sweep',
        projectKey: 'kestrel',
        title: 'Upgrade cilium/ebpf to v0.16 and add 30s orphan netns ring-buffer sweep',
        description:
            'Eliminate kmalloc-256 kernel slab leak caused by short-lived Firecracker microVM network namespaces exiting before perf events drain.',
        status: 'in_progress',
        priority: 'high',
        dueDate: '2026-12-08',
        estimateMinutes: 540,
        createdAt: '2026-10-16T10:00:00.000Z',
        updatedAt: '2026-11-28T14:20:00.000Z',
        tags: ['performance', 'incident'],
        timeEntries: [
            {
                startedAt: '2026-10-20T14:00:00.000Z',
                durationMinutes: 210,
                note: 'Reproduced slab leak in staging with 500 rapid microVM spawn/teardown cycles',
            },
            {
                startedAt: '2026-11-25T10:30:00.000Z',
                durationMinutes: 140,
                note: 'Verified zero slab growth over 48h soak test with v0.16',
            },
        ],
    },
    {
        key: 'task-kestrel-burn-rate',
        projectKey: 'kestrel',
        title: 'Roll out multi-window SLO burn-rate PagerDuty alerts',
        description:
            'Replace static CPU threshold pages with 1h/5m fast-burn and 6h/30m slow-burn SLO alerts across AetherPay and Vanguard.',
        status: 'completed',
        priority: 'medium',
        dueDate: '2026-06-01',
        estimateMinutes: 420,
        createdAt: '2026-05-20T09:00:00.000Z',
        updatedAt: '2026-05-30T15:00:00.000Z',
        tags: ['architecture'],
        timeEntries: [
            {
                startedAt: '2026-05-24T11:00:00.000Z',
                durationMinutes: 195,
                note: 'Generated Prometheus recording rules for 99.95% availability SLO',
            },
        ],
    },

    // --- Vanguard Auth & SSO ---
    {
        key: 'task-vanguard-xsw-fix',
        projectKey: 'vanguard',
        title: 'Harden SAML 2.0 parser against XML Signature Wrapping (XSW)',
        description:
            'Reject SAMLResponses containing multiple Assertion nodes, enforce strict XPath ID uniqueness, and bind InResponseTo to single-use Redis nonces.',
        status: 'completed',
        priority: 'urgent',
        dueDate: '2025-05-30',
        estimateMinutes: 480,
        createdAt: '2025-05-22T09:00:00.000Z',
        updatedAt: '2025-05-28T17:00:00.000Z',
        tags: ['security', 'compliance'],
        timeEntries: [
            {
                startedAt: '2025-05-23T10:00:00.000Z',
                durationMinutes: 220,
                note: 'Added XSW regression test vectors from OWASP SAML cheat sheet',
            },
        ],
    },
    {
        key: 'task-vanguard-passkey-recovery',
        projectKey: 'vanguard',
        title: 'Implement Argon2id single-use WebAuthn recovery codes',
        description:
            'Generate 8 single-use 12-character recovery codes hashed with Argon2id when a user enrolls their first hardware passkey.',
        status: 'completed',
        priority: 'high',
        dueDate: '2026-02-01',
        estimateMinutes: 420,
        createdAt: '2026-01-17T09:00:00.000Z',
        updatedAt: '2026-01-29T16:15:00.000Z',
        tags: ['security'],
        timeEntries: [
            {
                startedAt: '2026-01-21T13:00:00.000Z',
                durationMinutes: 180,
                note: 'Implemented Argon2id hashing and constant-time code consumption',
            },
        ],
    },
    {
        key: 'task-vanguard-jwt-rotation',
        projectKey: 'vanguard',
        title: 'Zero-downtime JWKS Ed25519 signing key rotation',
        description:
            'Publish upcoming public key to /.well-known/jwks.json 24 hours before promoting it to active signing key so downstream services cache it cleanly.',
        status: 'in_progress',
        priority: 'high',
        dueDate: '2026-12-15',
        estimateMinutes: 360,
        createdAt: '2026-11-01T09:00:00.000Z',
        updatedAt: '2026-11-25T16:10:00.000Z',
        tags: ['security', 'architecture'],
        timeEntries: [
            {
                startedAt: '2026-11-18T10:00:00.000Z',
                durationMinutes: 135,
                note: 'Added staged key slot to JWKS endpoint with 1h Cache-Control',
            },
        ],
    },

    // --- Helios Mobile POS ---
    {
        key: 'task-helios-crdt-compaction',
        projectKey: 'helios',
        title: 'Compact SQLite HLC mutation log after server acknowledgement',
        description:
            'Prevent unbounded local SQLite growth on retail iPads by pruning acknowledged CRDT delta entries older than 14 days.',
        status: 'completed',
        priority: 'medium',
        dueDate: '2025-08-10',
        estimateMinutes: 480,
        createdAt: '2025-07-16T09:00:00.000Z',
        updatedAt: '2025-08-08T15:30:00.000Z',
        tags: ['architecture', 'performance'],
        timeEntries: [
            {
                startedAt: '2025-07-24T11:00:00.000Z',
                durationMinutes: 210,
                note: 'Implemented checkpoint compaction vacuum job on background thread',
            },
        ],
    },
    {
        key: 'task-helios-printer-ping',
        projectKey: 'helios',
        title: 'Fix Star TSP143III Bluetooth idle disconnect with 20m ESC/POS keepalive',
        description:
            'Send 2-byte DLE EOT status ping every 20 minutes to prevent iOS 19 from dropping Bluetooth SPP socket during slow retail hours.',
        status: 'completed',
        priority: 'high',
        dueDate: '2026-02-20',
        estimateMinutes: 240,
        createdAt: '2026-02-07T10:30:00.000Z',
        updatedAt: '2026-02-14T14:00:00.000Z',
        tags: ['incident'],
        timeEntries: [
            {
                startedAt: '2026-02-10T14:00:00.000Z',
                durationMinutes: 120,
                note: 'Tested 6-hour idle keepalive against Star Micronics printer hardware',
            },
        ],
    },
    {
        key: 'task-helios-tax-sync',
        projectKey: 'helios',
        title: 'Offline state sales tax rate table sync',
        description: 'Bundle signed state/county tax rate SQLite snapshot for offline checkout calculation.',
        status: 'blocked',
        priority: 'medium',
        dueDate: '2026-10-01',
        estimateMinutes: 360,
        createdAt: '2026-07-10T09:00:00.000Z',
        updatedAt: '2026-09-14T15:30:00.000Z',
        tags: ['blocked', 'compliance'],
        blocker: {
            reason: 'Blocked pending Finance Ops sign-off on Q4 state nexus tax rate tables and project pause until Q1 2027 hardware refresh.',
            waitingContactKey: 'rachel',
            followUpAt: '2027-01-15T10:00:00.000Z',
        },
        timeEntries: [
            {
                startedAt: '2026-07-18T10:00:00.000Z',
                durationMinutes: 90,
                note: 'Drafted Ed25519-signed tax bundle manifest schema',
            },
        ],
    },

    // --- Nimbus Data Lakehouse ---
    {
        key: 'task-nimbus-debezium-cdc',
        projectKey: 'nimbus',
        title: 'Deploy Debezium Postgres CDC connector to Iceberg bronze tables',
        description:
            'Stream AetherPay ledger_events and settlements into S3-backed Apache Iceberg tables with exactly-once Kafka Connect offsets.',
        status: 'completed',
        priority: 'high',
        dueDate: '2025-07-15',
        estimateMinutes: 960,
        createdAt: '2025-05-01T09:00:00.000Z',
        updatedAt: '2025-07-12T17:45:00.000Z',
        tags: ['migration', 'architecture'],
        timeEntries: [
            {
                startedAt: '2025-05-12T09:30:00.000Z',
                durationMinutes: 270,
                note: 'Configured Postgres logical replication slot and Debezium heartbeat',
            },
            {
                startedAt: '2025-06-03T13:00:00.000Z',
                durationMinutes: 240,
                note: 'Verified schema evolution handling for nullable columns',
            },
        ],
    },
    {
        key: 'task-nimbus-zorder',
        projectKey: 'nimbus',
        title: 'Schedule hourly Iceberg Z-order compaction on (merchant_id, created_at)',
        description:
            'Compact 40k daily small Parquet files into 256MB Z-ordered blocks, cutting Trino P95 scan time from 48s to under 2s.',
        status: 'completed',
        priority: 'high',
        dueDate: '2025-09-01',
        estimateMinutes: 480,
        createdAt: '2025-08-20T09:00:00.000Z',
        updatedAt: '2025-08-29T16:00:00.000Z',
        tags: ['performance'],
        dependsOnKeys: ['task-nimbus-debezium-cdc'],
        timeEntries: [
            {
                startedAt: '2025-08-23T10:00:00.000Z',
                durationMinutes: 195,
                note: 'Tuned Spark rewrite_data_files target-file-size-bytes=268435456',
            },
        ],
    },
    {
        key: 'task-nimbus-redshift-decom',
        projectKey: 'nimbus',
        title: 'Decommission legacy Redshift ra3.4xlarge cluster',
        description:
            'Take final EBS/S3 snapshot, verify 30-day dbt parity in Trino, and terminate Redshift cluster to save $14k/month.',
        status: 'completed',
        priority: 'high',
        dueDate: '2026-08-30',
        estimateMinutes: 300,
        createdAt: '2026-08-15T09:00:00.000Z',
        updatedAt: '2026-08-29T18:00:00.000Z',
        tags: ['cost-optimization', 'migration'],
        dependsOnKeys: ['task-nimbus-zorder'],
        timeEntries: [
            {
                startedAt: '2026-08-28T14:00:00.000Z',
                durationMinutes: 165,
                note: 'Completed final parity audit and terminated Redshift cluster',
            },
        ],
    },

    // --- Sentinel CI/CD Runner ---
    {
        key: 'task-sentinel-rootfs',
        projectKey: 'sentinel',
        title: 'Build pre-warmed Firecracker snapshot pipeline for Node 24 + Go 1.25',
        description:
            'Generate weekly copy-on-write NVMe rootfs images and memory snapshots achieving 140ms microVM cold start.',
        status: 'completed',
        priority: 'high',
        dueDate: '2025-10-25',
        estimateMinutes: 720,
        createdAt: '2025-10-08T09:00:00.000Z',
        updatedAt: '2025-10-22T17:15:00.000Z',
        tags: ['performance', 'architecture'],
        timeEntries: [
            {
                startedAt: '2025-10-12T10:00:00.000Z',
                durationMinutes: 240,
                note: 'Automated ext4 rootfs build + Firecracker snapshot warmup',
            },
        ],
    },
    {
        key: 'task-sentinel-cosign',
        projectKey: 'sentinel',
        title: 'Enforce Sigstore Cosign attestation verification in Kyverno admission',
        description:
            'Require keyless OIDC Cosign signatures and Rekor transparency log entries for all production Kubernetes deployments.',
        status: 'completed',
        priority: 'high',
        dueDate: '2026-07-15',
        estimateMinutes: 420,
        createdAt: '2026-07-03T09:00:00.000Z',
        updatedAt: '2026-07-12T16:00:00.000Z',
        tags: ['security', 'compliance'],
        timeEntries: [
            {
                startedAt: '2026-07-07T11:00:00.000Z',
                durationMinutes: 180,
                note: 'Deployed Kyverno ClusterPolicy verifying GitHub/Sentinel OIDC issuer',
            },
        ],
    },
    {
        key: 'task-sentinel-cache-metrics',
        projectKey: 'sentinel',
        title: 'Export Bazel/Turbo remote cache hit-rate metrics to Kestrel',
        description:
            'Emit per-repo CAS hit/miss ratio and S3 eviction bytes to Prometheus so we catch cache regressions early.',
        status: 'not_started',
        priority: 'medium',
        dueDate: '2026-12-22',
        estimateMinutes: 240,
        createdAt: '2026-11-15T09:00:00.000Z',
        updatedAt: '2026-11-29T11:50:00.000Z',
        tags: ['performance', 'tech-debt'],
        timeEntries: [],
    },

    // --- Pulse Customer Portal ---
    {
        key: 'task-pulse-redirects',
        projectKey: 'pulse',
        title: 'Deploy Cloudflare 301 redirect rules and archive legacy invoice bucket',
        description:
            'Redirect /billing/* to AetherPay Merchant Dashboard and transition 4 years of PDF invoices to S3 Glacier Deep Archive.',
        status: 'completed',
        priority: 'medium',
        dueDate: '2026-04-30',
        estimateMinutes: 240,
        createdAt: '2026-04-02T09:00:00.000Z',
        updatedAt: '2026-04-30T17:00:00.000Z',
        tags: ['migration'],
        timeEntries: [
            {
                startedAt: '2026-04-20T10:00:00.000Z',
                durationMinutes: 135,
                note: 'Verified 301 redirect map and S3 Glacier lifecycle rule',
            },
        ],
    },
];

export const SEED_DOCUMENTS: SeedDocument[] = [
    {
        key: 'doc-aether-loadtest',
        projectKey: 'aetherpay',
        title: 'Q3 2026 AetherPay Load Test Latency Matrix',
        fileName: 'q3-2026-aetherpay-loadtest.csv',
        extension: '.csv',
        mediaType: 'text/csv',
        createdAt: '2026-09-22T14:00:00.000Z',
        updatedAt: '2026-09-22T14:00:00.000Z',
        tags: ['performance'],
        content: `endpoint,tps,p50_ms,p95_ms,p99_ms,error_rate,notes
POST /v1/payments,4200,11.2,24.8,38.1,0.0002,Postgres r6i.4xlarge + zstd Kafka batching
POST /v1/refunds,850,9.4,19.1,29.4,0.0000,Idempotency hit ratio 4.2%
GET /v1/ledger/balance,6100,3.1,7.8,14.2,0.0000,Read replica pool 64 connections
POST /webhooks/adyen,1900,6.5,14.0,22.7,0.0001,3DS2 state stored in Redis cluster`,
    },
    {
        key: 'doc-vanguard-soc2',
        projectKey: 'vanguard',
        title: 'SOC2 Type II Identity & Access Control Matrix',
        fileName: 'soc2-access-control-matrix.md',
        extension: '.md',
        mediaType: 'text/markdown',
        createdAt: '2026-08-12T10:00:00.000Z',
        updatedAt: '2026-08-12T10:00:00.000Z',
        tags: ['security', 'compliance'],
        content: `# SOC2 Type II Access Control Matrix (Vanguard Auth)

- **CC6.1 Logical Access**: Hardware WebAuthn passkeys required for all production admin portals.
- **CC6.2 Deprovisioning**: Okta SCIM 2.0 webhook revokes OAuth2 refresh tokens within 4 seconds via Redis pub/sub.
- **CC6.6 Encryption in Transit**: TLS 1.3 enforced at Envoy ingress; mTLS SPIFFE IDs between internal microservices.
- **CC6.7 Key Rotation**: Ed25519 JWKS signing keys rotated every 30 days with 24-hour pre-publish window.`,
    },
    {
        key: 'doc-nimbus-cost',
        projectKey: 'nimbus',
        title: 'Nimbus Lakehouse vs Redshift Monthly Cost Comparison',
        fileName: 'nimbus-cost-comparison.txt',
        extension: '.txt',
        mediaType: 'text/plain',
        createdAt: '2026-08-29T17:30:00.000Z',
        updatedAt: '2026-08-29T17:30:00.000Z',
        tags: ['cost-optimization', 'migration'],
        content: `Redshift Legacy Cluster (4x ra3.4xlarge): $18,200 / month
Nimbus Lakehouse (Trino Spot + S3 Iceberg + Debezium): $4,150 / month
Net Monthly Savings: $14,050 / month ($168,600 annualized)
Average dbt Incremental Model Runtime: dropped from 42m to 11m.`,
    },
];

export const SEED_LINKS: SeedLink[] = [
    {
        sourceType: 'note',
        sourceKey: 'aether-adr-014',
        targetType: 'task',
        targetKey: 'task-aether-idempotency',
        relationship: 'implements',
    },
    {
        sourceType: 'note',
        sourceKey: 'aether-postmortem-webhook',
        targetType: 'task',
        targetKey: 'task-aether-dlq-replay',
        relationship: 'remediation',
    },
    {
        sourceType: 'note',
        sourceKey: 'aether-meeting-adyen',
        targetType: 'task',
        targetKey: 'task-aether-adyen-3ds2',
        relationship: 'tracks',
    },
    {
        sourceType: 'note',
        sourceKey: 'aether-q3-loadtest',
        targetType: 'document',
        targetKey: 'doc-aether-loadtest',
        relationship: 'references',
    },
    {
        sourceType: 'note',
        sourceKey: 'kestrel-cardinality-incident',
        targetType: 'task',
        targetKey: 'task-kestrel-cardinality-guard',
        relationship: 'remediation',
    },
    {
        sourceType: 'note',
        sourceKey: 'kestrel-ebpf-leak',
        targetType: 'task',
        targetKey: 'task-kestrel-ebpf-sweep',
        relationship: 'tracks',
    },
    {
        sourceType: 'note',
        sourceKey: 'vanguard-saml-audit',
        targetType: 'task',
        targetKey: 'task-vanguard-xsw-fix',
        relationship: 'remediation',
    },
    {
        sourceType: 'note',
        sourceKey: 'vanguard-soc2-review',
        targetType: 'document',
        targetKey: 'doc-vanguard-soc2',
        relationship: 'references',
    },
    {
        sourceType: 'note',
        sourceKey: 'nimbus-redshift-sunset',
        targetType: 'document',
        targetKey: 'doc-nimbus-cost',
        relationship: 'references',
    },
    {
        sourceType: 'note',
        sourceKey: 'helios-pause-decision',
        targetType: 'task',
        targetKey: 'task-helios-tax-sync',
        relationship: 'blocks',
    },
];

export const SEED_REMINDERS: SeedReminder[] = [
    {
        entityType: 'task',
        entityKey: 'task-aether-hmac-rotation',
        dueAt: '2026-12-05T10:00:00.000Z',
        message: 'Follow up with Marcus Vance on Vault KV v2 AppRole policy for HMAC rotation',
        status: 'pending',
    },
    {
        entityType: 'task',
        entityKey: 'task-kestrel-ebpf-sweep',
        dueAt: '2026-12-07T09:30:00.000Z',
        message: 'Check 7-day kernel slab soak test metrics before promoting eBPF v0.16 to prod',
        status: 'pending',
    },
    {
        entityType: 'task',
        entityKey: 'task-aether-adyen-3ds2',
        dueAt: '2026-12-12T14:00:00.000Z',
        message: 'Verify Adyen EU 3DS2 RedirectShopper test cases with Lucas Meyer',
        status: 'pending',
    },
];
