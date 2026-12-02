import type { SeedDocument, SeedNote, SeedTask } from './realistic-dataset.ts';

interface MilestoneTopic {
    phase: string;
    noteTitle: string;
    noteBody: string;
    taskTitle: string;
    taskDesc: string;
    subtaskTitle?: string;
    subtaskDesc?: string;
    tags: string[];
    priority: 'low' | 'medium' | 'high' | 'urgent';
    timeNotes: [string, string, string];
}

interface ProjectTimelineSpec {
    projectKey: string;
    projectName: string;
    lead: string;
    collaborator: string;
    topics: MilestoneTopic[];
}

function buildWeeklyWindows(): Array<{
    year: number;
    month: number;
    day: number;
    label: string;
    weekNum: number;
}> {
    const windows: Array<{ year: number; month: number; day: number; label: string; weekNum: number }> = [];
    const start = new Date('2024-12-02T09:00:00.000Z');
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    for (let w = 0; w < 104; w++) {
        const d = new Date(start.getTime() + w * 7 * 86_400_000);
        const year = d.getUTCFullYear();
        const month = d.getUTCMonth() + 1;
        const day = d.getUTCDate();
        windows.push({
            year,
            month,
            day,
            label: `${monthNames[month - 1]} ${year} W${(w % 4) + 1}`,
            weekNum: w + 1,
        });
    }
    return windows;
}

const WEEK_WINDOWS = buildWeeklyWindows();

const PROJECT_SPECS: ProjectTimelineSpec[] = [
    {
        projectKey: 'aetherpay',
        projectName: 'AetherPay Gateway',
        lead: 'Priya Nair',
        collaborator: 'David Chen',
        topics: [
            {
                phase: 'Double-Entry Ledger Core',
                noteTitle: 'Double-Entry Ledger Schema & Immutable Journal Review',
                noteBody:
                    'Reviewed balanced debit/credit journal constraints with FinOps. Enforced zero-sum invariant trigger on ledger_postings and BIGINT minor-unit amounts.',
                taskTitle: 'Implement double-entry ledger posting engine with zero-sum check',
                taskDesc:
                    'Ensure every payment capture, refund, and chargeback writes balanced debit and credit postings inside a single serializable transaction.',
                subtaskTitle: 'Add Postgres CHECK constraint for non-zero posting pairs',
                subtaskDesc:
                    'Verify concurrent transfers never violate account balance invariants under pgbench.',
                tags: ['architecture', 'compliance'],
                priority: 'high',
                timeNotes: [
                    'Drafted ledger_accounts and ledger_postings SQL migrations',
                    'Implemented Go transactional posting repository',
                    'Ran 50-thread pgbench concurrency stress test',
                ],
            },
            {
                phase: 'PgBouncer & Connection Pooling',
                noteTitle: 'PgBouncer Transaction Pooling & pgx Prepared Statement Tuning',
                noteBody:
                    'Switched payment-api from session pooling to PgBouncer transaction pooling. Reduced active Postgres backend connections from 640 to 85 per primary.',
                taskTitle: 'Roll out PgBouncer transaction pooling across eu-west-1 and us-east-1',
                taskDesc: 'Configure pgx v5 QueryExecModeCacheDescribe and tune server_lifetime=1800s.',
                tags: ['performance', 'architecture'],
                priority: 'high',
                timeNotes: [
                    'Configured PgBouncer INI and TLS client auth',
                    'Updated pgx connection pool settings in Go service',
                    'Verified P99 query latency stayed under 12ms',
                ],
            },
            {
                phase: 'Settlement Reconciliation',
                noteTitle: 'T+1 Settlement Batch Reconciliation & FX Variance Sync',
                noteBody:
                    'Audited EUR, GBP, and JPY settlement files from Stripe and Adyen. Automated nightly variance detection for discrepancies above $5.00.',
                taskTitle: 'Build nightly T+1 settlement CSV reconciler',
                taskDesc:
                    'Parse acquirer settlement reports, match against ledger_postings by acquirer_ref, and post alerts to #finops-alerts.',
                subtaskTitle: 'Handle multi-currency correspondent bank fee deductions',
                subtaskDesc: 'Record intermediary wire fees in dedicated fee_expense ledger account.',
                tags: ['meeting', 'compliance'],
                priority: 'medium',
                timeNotes: [
                    'Built streaming CSV parser for Adyen settlement detail',
                    'Implemented fuzzy matching on truncated bank references',
                    'Added Slack webhook alert for unmatched batches',
                ],
            },
            {
                phase: 'Acquirer Failover Routing',
                noteTitle: 'Chaos Drill: Acquirer 502 Failover & Dynamic BIN Routing',
                noteBody:
                    'Simulated 100% HTTP 502 from primary acquirer for 4 minutes. Dynamic router shifted 98.4% of card auth traffic to secondary acquirer in 12 seconds.',
                taskTitle: 'Implement sliding-window acquirer health decay and auto-drain',
                taskDesc:
                    'Track 60-second error budget per acquirer BIN range and automatically shift weight when 5xx rate exceeds 3%.',
                tags: ['performance', 'incident'],
                priority: 'high',
                timeNotes: [
                    'Added EWMA latency and error-rate tracker per acquirer',
                    'Wired circuit-breaker state into BIN router',
                    'Executed staging chaos drill and recorded recovery time',
                ],
            },
            {
                phase: 'Chargeback & Dispute API',
                noteTitle: 'Chargeback Evidence Upload & Webhook State Machine',
                noteBody:
                    'Aligned dispute lifecycle states (needs_response, under_review, won, lost) across Stripe and Adyen webhooks.',
                taskTitle: 'Build unified dispute evidence submission endpoint',
                taskDesc:
                    'Allow merchants to upload PDF receipts and shipping tracking via S3 presigned URLs and forward to acquirer dispute APIs.',
                tags: ['architecture', 'meeting'],
                priority: 'medium',
                timeNotes: [
                    'Designed unified dispute_events state machine',
                    'Implemented Adyen Defense API adapter',
                    'Added E2E webhook replay tests for dispute won/lost',
                ],
            },
            {
                phase: 'Partition Maintenance',
                noteTitle: 'pg_partman Daily Partition Drop & Vacuum Freeze Audit',
                noteBody:
                    'Verified pg_partman drops expired 7-day idempotency partitions without acquiring AccessExclusiveLock on active payment writes.',
                taskTitle: 'Emit pg_partman maintenance metrics to Kestrel Prometheus',
                taskDesc: 'Track partition creation lead-time and drop duration in milliseconds.',
                tags: ['tech-debt', 'performance'],
                priority: 'low',
                timeNotes: [
                    'Configured pg_partman background worker schedule',
                    'Added custom SQL exporter gauge for oldest partition',
                    'Verified zero lock contention during peak traffic',
                ],
            },
        ],
    },
    {
        projectKey: 'kestrel',
        projectName: 'Kestrel Observability',
        lead: 'Elena Rostova',
        collaborator: 'Hana Takahashi',
        topics: [
            {
                phase: 'OTel Collector Pipeline',
                noteTitle: 'OpenTelemetry gRPC Collector Backpressure & Memory Limiter',
                noteBody:
                    'Configured memory_limiter processor at 80% RSS with queued_retry exporter so traffic bursts drop low-priority debug spans instead of OOMing collectors.',
                taskTitle: 'Tune OTel collector batch and memory_limiter processors',
                taskDesc:
                    'Set send_batch_size=8192, timeout=2s, and spike_limit_percentage=25 across DaemonSet and Gateway tiers.',
                tags: ['performance', 'architecture'],
                priority: 'high',
                timeNotes: [
                    'Profiled OTel collector heap allocations under 120k spans/sec',
                    'Tuned GOMEMLIMIT and memory_limiter thresholds',
                    'Validated graceful backpressure during load test',
                ],
            },
            {
                phase: 'ClickHouse Keeper Migration',
                noteTitle: 'ClickHouse Keeper Raft Quorum & ZooKeeper Removal',
                noteBody:
                    'Migrated from external 3-node JVM ZooKeeper ensemble to embedded ClickHouse Keeper, cutting 12GB RAM overhead and simplifying upgrades.',
                taskTitle: 'Cut over ClickHouse replication metadata to ClickHouse Keeper',
                taskDesc:
                    'Snapshot ZooKeeper znodes, bootstrap 3-node Keeper quorum, and decommission legacy zk-01..03.',
                subtaskTitle: 'Verify zero replication queue lag after Keeper cutover',
                subtaskDesc: 'Monitor system.replication_queue across all 4 ClickHouse shards for 14 days.',
                tags: ['migration', 'cost-optimization'],
                priority: 'medium',
                timeNotes: [
                    'Converted ZooKeeper snapshot to Keeper state',
                    'Performed rolling restart of ClickHouse shards',
                    'Decommissioned legacy ZooKeeper EC2 nodes',
                ],
            },
            {
                phase: 'Tail-Based Trace Sampling',
                noteTitle: 'Tail-Based Trace Sampling Policy & Cost Calibration',
                noteBody:
                    'Retained 100% of HTTP 5xx and latency > 500ms traces while sampling healthy 200 OK healthchecks at 1%. Cut ClickHouse ingest volume by 58%.',
                taskTitle: 'Deploy consistent-hash load-balancing exporter for tail sampling',
                taskDesc:
                    'Route spans sharing a trace_id to the same OTel gateway pod so tail_sampling sees complete traces.',
                tags: ['cost-optimization', 'performance'],
                priority: 'high',
                timeNotes: [
                    'Configured loadbalancing exporter by traceID',
                    'Wrote tail_sampling policies for payment and auth tiers',
                    'Verified zero broken parent-child span links',
                ],
            },
            {
                phase: 'Dashboard GitOps',
                noteTitle: 'Grafana Dashboard-as-Code Jsonnet & CI Diff Gate',
                noteBody:
                    'Eliminated dashboard drift by moving 42 Grafana dashboards into Jsonnet modules checked by Sentinel CI before Terraform apply.',
                taskTitle: 'Migrate legacy PromQL latency panels to ClickHouse SQL',
                taskDesc:
                    'Replace expensive regex label matchers with pre-aggregated trace duration materialized views.',
                tags: ['tech-debt', 'architecture'],
                priority: 'low',
                timeNotes: [
                    'Created ClickHouse materialized view for P50/P95/P99',
                    'Converted 14 Grafana dashboards to Jsonnet',
                    'Added CI preview diff comment on PRs',
                ],
            },
        ],
    },
    {
        projectKey: 'vanguard',
        projectName: 'Vanguard Auth & SSO',
        lead: 'Marcus Vance',
        collaborator: 'Hana Takahashi',
        topics: [
            {
                phase: 'OIDC PKCE Enforcement',
                noteTitle: 'Deprecate Legacy OAuth2 Implicit Flow & Enforce PKCE S256',
                noteBody:
                    'Audited all 19 internal OAuth2 clients; migrated the last 2 SPA dashboards from implicit grant to Authorization Code + PKCE (S256).',
                taskTitle: 'Disable OAuth2 response_type=token globally in Vanguard',
                taskDesc:
                    'Flip forbid_implicit_flow=true after confirming zero legacy implicit token requests over 14 days.',
                tags: ['security', 'migration'],
                priority: 'high',
                timeNotes: [
                    'Added Prometheus counter for legacy implicit grant hits',
                    'Migrated internal admin SPA to PKCE S256',
                    'Enabled global implicit flow block',
                ],
            },
            {
                phase: 'OPA RBAC Engine',
                noteTitle: 'Rego RBAC Policy Engine & Partial Evaluation Benchmark',
                noteBody:
                    'Benchmarked Open Policy Agent bundle evaluation across 1,200 enterprise tenant roles; indexed partial evaluation achieved 0.4ms P99.',
                taskTitle: 'Build cross-tenant RBAC isolation regression matrix',
                taskDesc:
                    'Automate negative authorization tests verifying Tenant A tokens are denied on Tenant B endpoints across all 38 API scopes.',
                subtaskTitle: 'Add CI gate failing build on uncovered RBAC routes',
                subtaskDesc: 'Compare OpenAPI route table against Rego policy coverage.',
                tags: ['security', 'compliance'],
                priority: 'high',
                timeNotes: [
                    'Compiled Rego bundle with indexed partial eval',
                    'Wrote 114 cross-tenant isolation test cases',
                    'Integrated OPA coverage check into Sentinel CI',
                ],
            },
            {
                phase: 'SCIM 2.0 Directory Sync',
                noteTitle: 'Okta & Azure AD SCIM 2.0 Group Provisioning Review',
                noteBody:
                    'Standardized SCIM 2.0 /Users and /Groups PATCH semantics for nested Azure AD security groups and instant deprovisioning.',
                taskTitle: 'Implement Redis pub/sub refresh token revocation broadcast',
                taskDesc:
                    'Ensure SCIM user deactivation invalidates all active OAuth2 refresh tokens and edge sessions within 4 seconds.',
                tags: ['security', 'compliance'],
                priority: 'high',
                timeNotes: [
                    'Implemented SCIM PATCH filter expression parser',
                    'Built Redis pub/sub revocation listener in Envoy ext_authz',
                    'Measured end-to-end deprovision latency (2.1s P99)',
                ],
            },
            {
                phase: 'mTLS Service Identity',
                noteTitle: 'SPIFFE/SPIRE Workload Identity & Envoy mTLS Strict Mode',
                noteBody:
                    'Rolled out automatic 1-hour X.509 SVID rotation via SPIRE agent across all production namespaces.',
                taskTitle: 'Enforce Envoy STRICT mTLS between Vanguard and AetherPay',
                taskDesc:
                    'Reject plaintext HTTP calls on internal service mesh ports and verify SPIFFE SANs.',
                tags: ['security', 'architecture'],
                priority: 'medium',
                timeNotes: [
                    'Deployed SPIRE server/agent DaemonSet',
                    'Configured Envoy PeerAuthentication STRICT',
                    'Verified zero-downtime 1h SVID certificate rotation',
                ],
            },
        ],
    },
    {
        projectKey: 'helios',
        projectName: 'Helios Mobile POS',
        lead: 'Amara Okafor',
        collaborator: 'David Chen',
        topics: [
            {
                phase: 'Offline Queue UX',
                noteTitle: 'Offline Sync-Pending Queue UX & Cashier Reconciliation',
                noteBody:
                    'Pop-up store cashiers needed visibility into unsynced offline receipts before closing shifts. Added persistent header badge and retry trigger.',
                taskTitle: 'Implement offline mutation queue inspector drawer in POS app',
                taskDesc:
                    'Display pending SQLite HLC mutations, last sync timestamp, and manual force-sync button.',
                tags: ['architecture', 'meeting'],
                priority: 'medium',
                timeNotes: [
                    'Built SQLite pending-mutation count subscription hook',
                    'Designed cashier-friendly sync status drawer',
                    'Tested 80-receipt airplane-mode burst drain',
                ],
            },
            {
                phase: 'Barcode Scanner HID',
                noteTitle: 'Honeywell USB-C Barcode Scanner HID Debounce Fix',
                noteBody:
                    'Fixed duplicate SKU scan events when Honeywell scanners sent CR+LF terminators within 12ms on iPadOS.',
                taskTitle: 'Normalize HID keyboard wedge input across iOS and Android',
                taskDesc:
                    'Debounce identical SKU scans within 150ms unless manual quantity override is active.',
                tags: ['incident'],
                priority: 'medium',
                timeNotes: [
                    'Captured raw HID keystroke timing logs on iPadOS',
                    'Implemented 150ms scan deduplication buffer',
                    'Verified with 500 rapid consecutive SKU scans',
                ],
            },
            {
                phase: 'NFC Tap-to-Pay Spike',
                noteTitle: 'Stripe Terminal Tap-to-Pay on iPhone & Reader SDK Evaluation',
                noteBody:
                    'Evaluated Stripe Terminal SDK v4 vs Adyen NYC1 Bluetooth reader for pop-up events. Offline EMV deferred auth requires 24h settlement window.',
                taskTitle: 'Prototype offline EMV deferred-auth queue encryption',
                taskDesc:
                    'Encrypt stored deferred-auth payloads using iOS Secure Enclave key before SQLite persistence.',
                tags: ['security', 'architecture'],
                priority: 'high',
                timeNotes: [
                    'Integrated iOS Keychain Secure Enclave wrapper',
                    'Tested deferred-auth replay on reconnect',
                    'Documented PCI P2PE scope boundaries',
                ],
            },
        ],
    },
    {
        projectKey: 'nimbus',
        projectName: 'Nimbus Data Lakehouse',
        lead: 'Tomas Lindqvist',
        collaborator: 'Sarah Jenkins',
        topics: [
            {
                phase: 'Iceberg Snapshot Hygiene',
                noteTitle: 'Iceberg Snapshot Expiration & Orphan Parquet Vacuum Policy',
                noteBody:
                    'Scheduled weekly expire_snapshots retaining 7 days of time-travel history and cleaning unreferenced S3 Parquet files.',
                taskTitle: 'Automate Iceberg remove_orphan_files and S3 storage anomaly alert',
                taskDesc:
                    'Alert #data-platform if daily S3 warehouse prefix grows >15% without corresponding CDC row increase.',
                tags: ['cost-optimization', 'performance'],
                priority: 'low',
                timeNotes: [
                    'Configured Spark maintenance DAG for expire_snapshots',
                    'Added S3 inventory prefix size metric',
                    'Reclaimed 1.4 TB of orphaned staging Parquet files',
                ],
            },
            {
                phase: 'Trino Spot Autoscaling',
                noteTitle: 'Trino Fault-Tolerant Execution on Karpenter Spot Nodes',
                noteBody:
                    'Enabled Trino retry-policy=TASK with S3 exchange spooling so Spot instance interruptions no longer fail 20-minute dbt backfills.',
                taskTitle: 'Configure Karpenter Spot provisioner for Trino worker pool',
                taskDesc:
                    'Autoscale r6a.2xlarge Spot workers during 06:00–10:00 UTC dbt batch window with graceful 120s shutdown.',
                tags: ['cost-optimization', 'architecture'],
                priority: 'medium',
                timeNotes: [
                    'Enabled Trino fault-tolerant S3 exchange manager',
                    'Tuned Karpenter consolidation and Spot diversification',
                    'Cut Trino compute bill by 54%',
                ],
            },
            {
                phase: 'dbt Model Parity',
                noteTitle: 'dbt Incremental Models Migration & 30-Day Parity Audit',
                noteBody:
                    'Validated row-count and sum(amount_minor) parity across all 64 financial dbt models between Redshift and Trino Iceberg.',
                taskTitle: 'Migrate remaining 18 finance revenue dbt models to Iceberg',
                taskDesc:
                    'Convert Redshift DISTKEY/SORTKEY hints to Iceberg partitioning and Z-order clustering.',
                tags: ['migration', 'compliance'],
                priority: 'high',
                timeNotes: [
                    'Converted Redshift SQL macros to Trino ANSI SQL',
                    'Ran automated daily parity diff script',
                    'Signed off on 100% parity with FinOps',
                ],
            },
        ],
    },
    {
        projectKey: 'sentinel',
        projectName: 'Sentinel CI/CD Runner',
        lead: 'Elena Rostova',
        collaborator: 'Hana Takahashi',
        topics: [
            {
                phase: 'Bazel Cache Determinism',
                noteTitle: 'Bazel/Turbo Remote Cache Determinism & SOURCE_DATE_EPOCH Audit',
                noteBody:
                    'Found non-deterministic build timestamps busting Go cache keys; pinning SOURCE_DATE_EPOCH=0 raised remote cache hit rate from 61% to 91%.',
                taskTitle: 'Enforce deterministic build env in Firecracker runner wrapper',
                taskDesc:
                    'Strip host-specific env vars and inject SOURCE_DATE_EPOCH=0 for reproducible CI artifacts.',
                tags: ['performance', 'tech-debt'],
                priority: 'high',
                timeNotes: [
                    'Diffed two consecutive Go binary outputs with diffoscope',
                    'Patched microVM runner entrypoint env',
                    'Verified remote cache hit rate stabilized at 91%',
                ],
            },
            {
                phase: 'NVMe Scratch Pool',
                noteTitle: 'Bare-Metal NVMe Scratch Pool Wear-Leveling & fstrim Cron',
                noteBody:
                    'Configured weekly fstrim and SMART NVMe spare-capacity telemetry across 12 bare-metal runner hosts.',
                taskTitle: 'Alert Kestrel when runner NVMe available_spare drops below 20%',
                taskDesc: 'Export smartctl_nvme_available_spare gauge via node_exporter textfile collector.',
                tags: ['performance'],
                priority: 'low',
                timeNotes: [
                    'Added smartctl textfile collector cron on runner hosts',
                    'Created Grafana panel for NVMe TBW and spare blocks',
                    'Tested alert routing to #infra-hardware',
                ],
            },
            {
                phase: 'Runner Autoscaling',
                noteTitle: 'Ephemeral Runner Queue Depth Autoscaler & Warm Pool Sizing',
                noteBody:
                    'Tuned pre-warmed microVM pool size to 24 during US/EU overlap hours and 6 overnight, keeping PR queue wait under 3 seconds.',
                taskTitle: 'Implement time-of-day warm microVM pool scheduler',
                taskDesc:
                    'Adjust Firecracker snapshot warm-pool target based on GitHub Actions webhook queue depth.',
                tags: ['performance', 'cost-optimization'],
                priority: 'medium',
                timeNotes: [
                    'Built queue-depth poller for GitHub runner group',
                    'Added warm-pool scaling hysteresis to prevent thrashing',
                    'Reduced median PR CI wait time from 28s to 2.4s',
                ],
            },
        ],
    },
    {
        projectKey: 'pulse',
        projectName: 'Pulse Customer Portal',
        lead: 'David Chen',
        collaborator: 'Sarah Jenkins',
        topics: [
            {
                phase: 'Invoice PDF Export',
                noteTitle: 'Historical Invoice PDF Export & Checksum Manifest',
                noteBody:
                    'Exported 48,200 historical customer invoice PDFs from legacy Pulse RDS/S3 into immutable S3 Glacier Deep Archive with SHA-256 manifest.',
                taskTitle: 'Verify SHA-256 integrity of 48k archived Pulse invoice PDFs',
                taskDesc:
                    'Run parallel S3 inventory checksum verification before dropping legacy Pulse RDS database.',
                tags: ['migration', 'compliance'],
                priority: 'medium',
                timeNotes: [
                    'Wrote concurrent S3 copy + SHA-256 manifest generator',
                    'Verified 100% checksum match across 48,200 files',
                    'Enabled S3 Object Lock compliance retention',
                ],
            },
            {
                phase: 'Customer Traffic Drain',
                noteTitle: 'Legacy Portal Traffic Drain & Deprecation Banner Rollout',
                noteBody:
                    'Displayed 60-day sunset banner on pulse.acmecloud.dev and tracked daily active sessions dropping from 1,800 to 12 before cutover.',
                taskTitle: 'Migrate remaining 12 enterprise API key tenants to Vanguard',
                taskDesc:
                    'Coordinate with enterprise TAMs to rotate legacy Pulse API keys into Vanguard OAuth2 service accounts.',
                tags: ['migration', 'meeting'],
                priority: 'medium',
                timeNotes: [
                    'Identified last 12 active API consumers from Nginx logs',
                    'Sent migration guide and automated key-exchange CLI',
                    'Confirmed zero legacy API traffic for 14 consecutive days',
                ],
            },
            {
                phase: 'Decommission Checklist',
                noteTitle: 'Pulse RDS Snapshot & Terraform State Decommission',
                noteBody:
                    'Took final encrypted RDS snapshot, removed Pulse ECS services and ALB listeners, and archived repository as read-only.',
                taskTitle: 'Destroy legacy Pulse ECS cluster and RDS instance via Terraform',
                taskDesc:
                    'Apply final Terraform destroy plan after verifying Cloudflare 301 redirects serve all /billing/* paths.',
                tags: ['migration', 'cost-optimization'],
                priority: 'low',
                timeNotes: [
                    'Created final encrypted RDS manual snapshot',
                    'Applied Terraform destroy for Pulse ECS/ALB/RDS',
                    'Confirmed $2,400/mo AWS savings in FinOps report',
                ],
            },
        ],
    },
];

function formatDayIso(year: number, month: number, day: number, hour = 10): string {
    const mm = String(month).padStart(2, '0');
    const dd = String(day).padStart(2, '0');
    const hh = String(hour).padStart(2, '0');
    return `${year}-${mm}-${dd}T${hh}:15:00.000Z`;
}

function addDaysIso(baseIso: string, days: number): string {
    const d = new Date(baseIso);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString();
}

export function generateTwoYearHistory(): {
    notes: SeedNote[];
    tasks: SeedTask[];
    documents: SeedDocument[];
} {
    const notes: SeedNote[] = [];
    const tasks: SeedTask[] = [];
    const documents: SeedDocument[] = [];

    const cadenceTypes = ['Sprint Sync', 'Architecture Review', 'Release Readiness', 'On-Call Handoff'];

    PROJECT_SPECS.forEach((spec, pIdx) => {
        WEEK_WINDOWS.forEach((win, mIdx) => {
            const topic = spec.topics[(mIdx + pIdx) % spec.topics.length]!;
            const cadence = cadenceTypes[(mIdx + pIdx) % cadenceTypes.length]!;
            const createdAt = formatDayIso(win.year, win.month, win.day, 9 + (pIdx % 4));
            const updatedAt = addDaysIso(createdAt, 2 + (mIdx % 4));
            const isRecent = win.year === 2026 && win.month >= 11;
            const isOverdueWindow = win.year === 2026 && win.month === 10 && mIdx % 4 === 0;
            const isArchivedProject = spec.projectKey === 'pulse' || spec.projectKey === 'nimbus';

            // 1. Weekly engineering note per project (104 weeks = 104 notes per project)
            notes.push({
                key: `yr2-note-${spec.projectKey}-w${win.weekNum}`,
                projectKey: spec.projectKey,
                title: `[${win.label}] ${cadence}: ${topic.noteTitle}`,
                content: `<h2>${topic.phase} — ${cadence} (${win.label})</h2><p><strong>Participants:</strong> ${spec.lead}, ${spec.collaborator}</p><p>${topic.noteBody}</p><ul><li>Reviewed Week ${win.weekNum} deliverables and production telemetry for ${spec.projectName}.</li><li>Tracked follow-up engineering tasks and time allocation in DevLedger.</li></ul>`,
                createdAt,
                updatedAt,
                tags: topic.tags,
            });

            // 2. Weekly primary task per project (104 tasks per project)
            const taskKey = `yr2-task-${spec.projectKey}-w${win.weekNum}`;
            const taskCreated = addDaysIso(createdAt, 1);
            const taskUpdated = addDaysIso(taskCreated, isRecent ? 2 : 5);
            const dueDate = addDaysIso(taskCreated, isOverdueWindow ? 10 : isRecent ? 28 : 14).slice(0, 10);
            const status: SeedTask['status'] =
                isOverdueWindow && !isArchivedProject
                    ? 'in_progress'
                    : isRecent && !isArchivedProject
                      ? mIdx % 2 === 0
                          ? 'in_progress'
                          : 'not_started'
                      : 'completed';

            tasks.push({
                key: taskKey,
                projectKey: spec.projectKey,
                title: `${topic.taskTitle} (${win.label})`,
                description: topic.taskDesc,
                status,
                priority: topic.priority,
                dueDate,
                estimateMinutes: 480 + (mIdx % 3) * 120,
                createdAt: taskCreated,
                updatedAt: taskUpdated,
                tags: topic.tags,
                timeEntries: [
                    {
                        startedAt: addDaysIso(taskCreated, 1),
                        durationMinutes: 150 + (mIdx % 4) * 30,
                        note: topic.timeNotes[0],
                    },
                    {
                        startedAt: addDaysIso(taskCreated, 2),
                        durationMinutes: 180 + (pIdx % 3) * 30,
                        note: topic.timeNotes[1],
                    },
                    ...(status === 'completed'
                        ? [
                              {
                                  startedAt: addDaysIso(taskCreated, 4),
                                  durationMinutes: 120 + (mIdx % 2) * 45,
                                  note: topic.timeNotes[2],
                              },
                          ]
                        : []),
                ],
            });

            // 3. Subtask on every 4th week for realistic parent/child hierarchy
            if (topic.subtaskTitle && mIdx % 4 === 0) {
                tasks.push({
                    key: `${taskKey}-sub`,
                    projectKey: spec.projectKey,
                    parentKey: taskKey,
                    title: `${topic.subtaskTitle} (${win.label})`,
                    description: topic.subtaskDesc ?? topic.taskDesc,
                    status,
                    priority: 'medium',
                    dueDate,
                    estimateMinutes: 240,
                    createdAt: addDaysIso(taskCreated, 2),
                    updatedAt: taskUpdated,
                    tags: topic.tags,
                    timeEntries: [
                        {
                            startedAt: addDaysIso(taskCreated, 3),
                            durationMinutes: 110,
                            note: `Completed subtask verification for ${topic.phase}`,
                        },
                    ],
                });
            }
        });

        // 4. Quarterly architecture/ops summary document per project (2 per project = 14 extra docs)
        documents.push(
            {
                key: `yr2-doc-${spec.projectKey}-2025`,
                projectKey: spec.projectKey,
                title: `${spec.projectName} — 2025 Annual Engineering Review`,
                fileName: `${spec.projectKey}-2025-annual-review.md`,
                extension: '.md',
                mediaType: 'text/markdown',
                createdAt: '2025-12-18T15:00:00.000Z',
                updatedAt: '2025-12-18T15:00:00.000Z',
                tags: ['architecture', 'decision'],
                content: `# ${spec.projectName} — 2025 Annual Engineering Review\n\nLead: ${spec.lead}\nCollaborator: ${spec.collaborator}\n\n## Key 2025 Milestones\n- ${spec.topics[0]!.noteTitle}: ${spec.topics[0]!.noteBody}\n- ${spec.topics[1]!.noteTitle}: ${spec.topics[1]!.noteBody}\n`,
            },
            {
                key: `yr2-doc-${spec.projectKey}-2026`,
                projectKey: spec.projectKey,
                title: `${spec.projectName} — 2026 Reliability & Cost Report`,
                fileName: `${spec.projectKey}-2026-reliability-report.txt`,
                extension: '.txt',
                mediaType: 'text/plain',
                createdAt: '2026-11-15T14:00:00.000Z',
                updatedAt: '2026-11-15T14:00:00.000Z',
                tags: ['performance', 'cost-optimization'],
                content: `${spec.projectName} 2026 Reliability & Cost Summary\nOwner: ${spec.lead}\n\nHighlights:\n- ${spec.topics[2 % spec.topics.length]!.noteTitle}: ${spec.topics[2 % spec.topics.length]!.noteBody}\n- Maintained 99.95%+ SLO compliance across production deployments.\n`,
            },
        );
    });

    return { notes, tasks, documents };
}
