import { CORE_MIGRATIONS } from './migrations-core.ts';
import { FEATURE_MIGRATIONS } from './migrations-features.ts';
import { RELATION_MIGRATIONS } from './migrations-relations.ts';
import { SEARCH_MIGRATIONS, VECTOR_BLOB_MIGRATIONS } from './migrations-search.ts';
import { SECURITY_MIGRATIONS } from './migrations-security.ts';
import { V26_MIGRATION } from './migrations-v26.ts';
import { V27_MIGRATION } from './migrations-v27.ts';

export const CURRENT_SCHEMA_VERSION = 27;
export const MIGRATIONS = [
    ...CORE_MIGRATIONS,
    ...RELATION_MIGRATIONS,
    ...SEARCH_MIGRATIONS,
    ...SECURITY_MIGRATIONS,
    ...VECTOR_BLOB_MIGRATIONS,
    ...FEATURE_MIGRATIONS,
    V26_MIGRATION,
    V27_MIGRATION,
];
