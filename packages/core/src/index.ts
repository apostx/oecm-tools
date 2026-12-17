// Reference implementation of the Open Enterprise Context Model: parsing, composition, validation
// and the normalized form.

export { bundleModel, serialize, type OutputFormat } from './bundle.ts';
export { canonicalize, cloneJson, sortMembers } from './canonical.ts';
export {
  camelCase,
  contractName,
  contractPackage,
  kindOf,
  KINDS,
  NUMERIC_SCALARS,
  pascalCase,
  type Kind,
} from './contracts.ts';
export {
  createDiagnostic,
  DIAGNOSTIC_SEVERITY,
  hasErrors,
  sortDiagnostics,
  type Diagnostic,
  type DiagnosticCode,
  type Location,
  type RelatedLocation,
  type Severity,
} from './diagnostics.ts';
export {
  DefaultLoader,
  decodeText,
  emptyLockfile,
  integrityOf,
  LOCKFILE_NAME,
  LockfileError,
  MemoryLoader,
  readLockfile,
  writeLockfile,
  type DefaultLoaderOptions,
  type Loader,
  type LoadResult,
  type Lockfile,
} from './loader.ts';
export {
  buildIndex,
  entitiesForm,
  INDEX_NAME,
  INDEX_VERSION,
  loadEntities,
  parseIndex,
  type EntitiesResult,
  type IndexEntry,
  type LoadedEntity,
  type LoadEntitiesOptions,
  type ModelIndex,
} from './model-index.ts';
export { parseSource, SourceMap, type ParseResult, type SourceDocument } from './parse.ts';
export {
  escapeToken,
  formatPointer,
  fragmentToPointer,
  parsePointer,
  PointerSyntaxError,
} from './pointer.ts';
export {
  DEFAULT_MAX_NODES,
  INCLUDE,
  INCLUDE_TEXT,
  resolveFragments,
  resolveRoot,
  type FragmentsResult,
  type ResolveOptions,
  type ResolveResult,
} from './resolve.ts';
export {
  assessReliability,
  DEFAULT_RELIABILITY_RULES,
  KNOWLEDGE_MEMBERS,
  MODEL_RECORD_MEMBERS,
  type Contradiction,
  type EntityReliability,
  type ReliabilityOptions,
  type ReliabilityRules,
} from './knowledge.ts';
export { MIGRATES_FROM, migrateModel, type MigrationResult } from './migrate.ts';
export {
  collectionNames,
  loadSchemas,
  modelMemberNames,
  schemaPath,
  SPEC_VERSION,
  validateSchema,
} from './schema.ts';
export {
  isLocalId,
  isReference,
  isSupportedVersion,
  loadModel,
  qualify,
  toUri,
  validateResolved,
  type Entity,
  type LoadOptions,
  type ModelInfo,
  type ModelResult,
  type Reference,
  type ValidateOptions,
} from './validate.ts';
