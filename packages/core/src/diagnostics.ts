// Diagnostics reported by the reference tooling. Codes are stable; spec/conformance.md lists them.

export type Severity = 'error' | 'warning';

export const DIAGNOSTIC_SEVERITY = {
  'parse-error': 'error',
  'duplicate-key': 'error',
  'unsupported-yaml': 'error',
  'include-invalid': 'error',
  'include-not-found': 'error',
  'include-pointer-not-found': 'error',
  'include-cycle': 'error',
  'include-unsupported-scheme': 'error',
  'include-unpinned': 'error',
  'include-integrity-mismatch': 'error',
  'include-not-allowed': 'error',
  'include-too-large': 'error',
  'model-too-large': 'error',
  'index-invalid': 'error',
  'index-unknown-entity': 'error',
  'index-stale': 'error',
  'missing-version': 'error',
  'unsupported-version': 'error',
  'version-mismatch': 'error',
  'model-namespace-conflict': 'error',
  'format-block-conflict': 'error',
  'unknown-member': 'error',
  'missing-member': 'error',
  'invalid-type': 'error',
  'invalid-value': 'error',
  'invalid-identifier': 'error',
  'duplicate-id': 'error',
  'unknown-reference': 'error',
  'wrong-reference-type': 'error',
  'ambiguous-reference': 'warning',
  'former-identifier': 'warning',
  'migrate-remote': 'warning',
  'containment-cycle': 'error',
  'duplicate-name': 'error',
  'unknown-name': 'error',
  'export-missing-member': 'error',
  'export-invalid-name': 'error',
  'export-changed': 'warning',
  'export-ignored-member': 'warning',
  'export-left-out': 'warning',
} as const satisfies Record<string, Severity>;

export type DiagnosticCode = keyof typeof DIAGNOSTIC_SEVERITY;

/** A place in a source document. Lines and columns start at 1. */
export interface Location {
  uri: string;
  line?: number;
  column?: number;
  endLine?: number;
  endColumn?: number;
}

export interface RelatedLocation {
  message: string;
  location: Location;
}

export interface Diagnostic {
  code: DiagnosticCode;
  severity: Severity;
  message: string;
  location?: Location;
  /** JSON Pointer of the value in the resolved root model, when the problem concerns one. */
  path?: string;
  related?: RelatedLocation[];
}

export function createDiagnostic(
  code: DiagnosticCode,
  message: string,
  location?: Location,
  extra: Pick<Diagnostic, 'path' | 'related'> = {},
): Diagnostic {
  const diagnostic: Diagnostic = { code, severity: DIAGNOSTIC_SEVERITY[code], message };
  if (location) diagnostic.location = location;
  if (extra.path !== undefined) diagnostic.path = extra.path;
  if (extra.related && extra.related.length > 0) diagnostic.related = extra.related;
  return diagnostic;
}

export function hasErrors(diagnostics: readonly Diagnostic[]): boolean {
  return diagnostics.some((diagnostic) => diagnostic.severity === 'error');
}

/** Sorts by document, position and code, and drops exact duplicates. */
export function sortDiagnostics(diagnostics: readonly Diagnostic[]): Diagnostic[] {
  const seen = new Set<string>();
  const unique: Diagnostic[] = [];
  for (const diagnostic of diagnostics) {
    const key = JSON.stringify([
      diagnostic.code,
      diagnostic.message,
      diagnostic.location?.uri,
      diagnostic.location?.line,
      diagnostic.location?.column,
    ]);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(diagnostic);
  }
  return unique.sort(
    (a, b) =>
      compare(a.location?.uri ?? '', b.location?.uri ?? '') ||
      (a.location?.line ?? 0) - (b.location?.line ?? 0) ||
      (a.location?.column ?? 0) - (b.location?.column ?? 0) ||
      compare(a.code, b.code) ||
      compare(a.message, b.message),
  );
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
