// The oecm command: validate, resolve, bundle, lock and export models, and assess their reliability.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, extname, isAbsolute, join, relative, resolve as resolvePath } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  assessReliability,
  buildIndex,
  bundleModel,
  canonicalize,
  DefaultLoader,
  emptyLockfile,
  entitiesForm,
  INDEX_NAME,
  loadEntities,
  LOCKFILE_NAME,
  LockfileError,
  loadModel,
  migrateModel,
  parseIndex,
  readLockfile,
  resolveRoot,
  serialize,
  SPEC_VERSION,
  toUri,
  validateResolved,
  writeLockfile,
  type Diagnostic,
  type EntityReliability,
  type LoadOptions,
  type Location,
  type ModelResult,
  type OutputFormat,
} from '@oecm/core';
import { EXPORTERS, parseQuery } from '@oecm/export';

export interface Io {
  stdout(text: string): void;
  stderr(text: string): void;
  cwd: string;
  /** Fetches remote content; the global fetch by default. */
  fetch?: typeof globalThis.fetch;
}

export const EXIT_OK = 0;
export const EXIT_INVALID = 1;
export const EXIT_USAGE = 2;

const HELP = `Usage: oecm <command> [options]

Commands:
  validate <file...>    Check models and report their problems
  resolve <file>        Write the normalized form of a model
  bundle <file>         Write a model as one document, with every include replaced
  lock <file>           Pin the remote content a model includes in the lock file
  migrate <file>        Rewrite a model of an earlier version for this version, in place
  export <file>         Write a model in an export format
  reliability <file>    Report how far the entities can be relied on, and contradicting claims
  index <file>          Write the index of a model: where each entity is written
  get <index> <id...>   Write some entities of a model, reading only the documents that hold them

Options:
  --format <format>     validate, reliability: text (default) or json; resolve, bundle, get: json
                        or yaml;
                        export: ${Object.keys(EXPORTERS).join(', ')}
  -o, --output <path>   resolve, bundle, index: write to a file instead of the standard output;
                        export: write the files into a directory
  --canonical           resolve: write the JSON Canonicalization Scheme (RFC 8785) form
  --strict              validate, export: fail on warnings too; export then writes nothing
  --query <query>       export --format oecm: only these members, as a selection set such as
                        '{ systems { name } }', or a file that holds it
  --partial             validate: references to entities that other models define are warnings
  --root <dir>          a directory that local includes may read from
                        (default: the directory of the model; get: of the index); repeat it
                        for several
  --allow-host <host>   a host that remote content may come from, such as schemas.example.com,
                        or *.example.com for its subdomains; repeat it for several
                        (default: any host whose content the lock file pins)
  --lockfile <file>     the lock file (default: oecm.lock.json next to the model)
  --offline             read remote content only from the cache
  --update              lock: fetch and pin all remote content again
  --at <time>           reliability: the time that ages count to, such as 2026-06-01T00:00:00Z
  --depth <n>           get: also the entities that they refer to, n steps away (default: 0)
  --select <pointer>    get: only this part of each entity, such as /description; repeat it for
                        several
  -h, --help            show this help
  -v, --version         show the version
`;

const OPTIONS = {
  format: { type: 'string' },
  output: { type: 'string', short: 'o' },
  canonical: { type: 'boolean' },
  strict: { type: 'boolean' },
  partial: { type: 'boolean' },
  lockfile: { type: 'string' },
  root: { type: 'string', multiple: true },
  'allow-host': { type: 'string', multiple: true },
  offline: { type: 'boolean' },
  update: { type: 'boolean' },
  at: { type: 'string' },
  depth: { type: 'string' },
  select: { type: 'string', multiple: true },
  query: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
} as const;

type OptionName = keyof typeof OPTIONS;

const COMMAND_OPTIONS: Record<string, readonly OptionName[]> = {
  validate: ['format', 'strict', 'partial', 'root', 'allow-host', 'lockfile', 'offline'],
  resolve: ['format', 'output', 'canonical', 'root', 'allow-host', 'lockfile', 'offline'],
  bundle: ['format', 'output', 'root', 'allow-host', 'lockfile', 'offline'],
  lock: ['root', 'allow-host', 'lockfile', 'offline', 'update'],
  migrate: ['root', 'allow-host', 'lockfile', 'offline'],
  export: ['format', 'output', 'strict', 'query', 'root', 'allow-host', 'lockfile', 'offline'],
  reliability: ['format', 'at', 'root', 'allow-host', 'lockfile', 'offline'],
  index: ['output', 'root', 'allow-host', 'lockfile', 'offline'],
  get: ['format', 'depth', 'select', 'root', 'allow-host', 'lockfile', 'offline'],
};

class UsageError extends Error {}

type Values = {
  [
    K in Exclude<OptionName, 'root' | 'allow-host' | 'select'>
  ]?: (typeof OPTIONS)[K]['type'] extends 'string' ? string : boolean;
} & { root?: string[]; 'allow-host'?: string[]; select?: string[] };

/** Runs the command line `argv` (without the node and script arguments); returns the exit code. */
export async function run(argv: readonly string[], io: Io): Promise<number> {
  try {
    const { values, positionals } = parseArgs({
      args: [...argv],
      options: OPTIONS,
      allowPositionals: true,
      strict: true,
    }) as { values: Values; positionals: string[] };
    if (values.version) {
      io.stdout(`oecm ${version()} (specification ${SPEC_VERSION})\n`);
      return EXIT_OK;
    }
    const [command, ...files] = positionals;
    if (values.help || command === undefined || command === 'help') {
      io.stdout(HELP);
      return command === undefined && !values.help ? EXIT_USAGE : EXIT_OK;
    }
    const allowed = COMMAND_OPTIONS[command];
    if (!allowed) throw new UsageError(`unknown command "${command}"`);
    for (const name of Object.keys(values) as OptionName[]) {
      if (!allowed.includes(name)) throw new UsageError(`${command} does not take --${name}`);
    }
    if (command === 'get') {
      if (files.length < 2) throw new UsageError('get needs an index file and entity identifiers');
      return await getEntities(files[0]!, files.slice(1), values, io);
    }
    if (files.length === 0) throw new UsageError(`${command} needs a model file`);
    if (command !== 'validate' && files.length > 1) {
      throw new UsageError(`${command} takes one model file`);
    }
    switch (command) {
      case 'validate':
        return await validate(files, values, io);
      case 'resolve':
        return await resolve(files[0]!, values, io);
      case 'bundle':
        return await bundle(files[0]!, values, io);
      case 'export':
        return await exportModel(files[0]!, values, io);
      case 'reliability':
        return await reliability(files[0]!, values, io);
      case 'index':
        return await indexModel(files[0]!, values, io);
      case 'migrate':
        return await migrate(files[0]!, values, io);
      default:
        return await lock(files[0]!, values, io);
    }
  } catch (error) {
    if (error instanceof UsageError || isParseArgsError(error)) {
      io.stderr(`oecm: ${(error as Error).message}\nRun "oecm --help" for usage.\n`);
      return EXIT_USAGE;
    }
    if (error instanceof LockfileError) {
      io.stderr(`oecm: ${error.message}\n`);
      return EXIT_INVALID;
    }
    throw error;
  }
}

function isParseArgsError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && code.startsWith('ERR_PARSE_ARGS_');
}

function version(): string {
  const require = createRequire(import.meta.url);
  return (require('../package.json') as { version: string }).version;
}

function loadOptions(values: Values, io: Io): LoadOptions {
  const options: LoadOptions = {};
  if (values.lockfile !== undefined) options.lockfile = resolvePath(io.cwd, values.lockfile);
  if (values.offline) options.offline = true;
  if (values.partial) options.partial = true;
  if (values.root !== undefined)
    options.roots = values.root.map((root) => resolvePath(io.cwd, root));
  if (values['allow-host'] !== undefined) options.allowedHosts = values['allow-host'];
  if (io.fetch) options.fetch = io.fetch;
  return options;
}

function entryUri(file: string, io: Io): string {
  return toUri(file, io.cwd);
}

async function validate(files: readonly string[], values: Values, io: Io): Promise<number> {
  const format = values.format ?? 'text';
  if (format !== 'text' && format !== 'json') {
    throw new UsageError(`validate writes text or json, not "${format}"`);
  }
  const results: Array<{ file: string; result: ModelResult }> = [];
  for (const file of files) {
    results.push({ file, result: await loadModel(entryUri(file, io), loadOptions(values, io)) });
  }
  const failed = (result: ModelResult): boolean =>
    !result.valid || (values.strict === true && result.diagnostics.length > 0);
  if (format === 'json') {
    const report = {
      valid: results.every(({ result }) => !failed(result)),
      results: results.map(({ file, result }) => ({
        file,
        valid: !failed(result),
        entities: result.entities.size,
        documents: result.documents,
        diagnostics: result.diagnostics,
      })),
    };
    io.stdout(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    for (const { file, result } of results) {
      for (const diagnostic of result.diagnostics)
        io.stdout(`${formatDiagnostic(diagnostic, io.cwd)}\n`);
      io.stdout(`${file}: ${summary(result)}\n`);
    }
  }
  return results.some(({ result }) => failed(result)) ? EXIT_INVALID : EXIT_OK;
}

function summary(result: ModelResult): string {
  const errors = result.diagnostics.filter((diagnostic) => diagnostic.severity === 'error').length;
  const warnings = result.diagnostics.length - errors;
  if (errors === 0 && warnings === 0) {
    return `valid, ${plural(result.entities.size, 'entity', 'entities')} in ${plural(result.documents.length, 'document')}`;
  }
  const counts = [
    ...(errors > 0 ? [plural(errors, 'error')] : []),
    ...(warnings > 0 ? [plural(warnings, 'warning')] : []),
  ];
  return errors > 0 ? `invalid, ${counts.join(', ')}` : `valid, ${counts.join(', ')}`;
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

async function resolve(file: string, values: Values, io: Io): Promise<number> {
  if (values.canonical && values.format !== undefined && values.format !== 'json') {
    throw new UsageError('--canonical writes JSON');
  }
  const format = outputFormat(values, 'json');
  const result = await loadModel(entryUri(file, io), loadOptions(values, io));
  reportProblems(result.diagnostics, io);
  if (!result.normalized) return EXIT_INVALID;
  const text = values.canonical
    ? canonicalize(result.normalized)
    : serialize(result.normalized, format);
  await output(text, values, io);
  return EXIT_OK;
}

async function bundle(file: string, values: Values, io: Io): Promise<number> {
  const format = outputFormat(values, /\.json$/i.test(file) ? 'json' : 'yaml');
  const result = await loadModel(entryUri(file, io), loadOptions(values, io));
  reportProblems(result.diagnostics, io);
  if (!result.valid || !result.normalized) return EXIT_INVALID;
  await output(
    serialize(bundleModel(result.resolved as Record<string, unknown>), format),
    values,
    io,
  );
  return EXIT_OK;
}

async function lock(file: string, values: Values, io: Io): Promise<number> {
  const uri = entryUri(file, io);
  const base = uri.startsWith('file:') ? dirname(fileURLToPath(uri)) : io.cwd;
  const lockfilePath = values.lockfile
    ? resolvePath(io.cwd, values.lockfile)
    : join(base, LOCKFILE_NAME);
  const existing = await readLockfile(lockfilePath);
  const lockfile = values.update ? emptyLockfile() : structuredClone(existing);
  const roots =
    values.root?.map((root) => resolvePath(io.cwd, root)) ??
    (uri.startsWith('file:') ? [base] : []);
  const loader = new DefaultLoader({
    lockfile,
    cacheDirectory: join(base, '.oecm', 'cache'),
    roots,
    pinNew: true,
    ...(values['allow-host'] ? { allowedHosts: values['allow-host'] } : {}),
    ...(values.offline ? { offline: true } : {}),
    ...(io.fetch ? { fetch: io.fetch } : {}),
  });
  const result = validateResolved(
    await resolveRoot(uri, { loader, roots: roots.map((root) => pathToFileURL(root).href) }),
  );
  for (const diagnostic of result.diagnostics)
    io.stdout(`${formatDiagnostic(diagnostic, io.cwd)}\n`);
  const resources = { ...(values.update ? existing.resources : {}), ...loader.lockfile.resources };
  const changed = JSON.stringify(resources) !== JSON.stringify(existing.resources);
  if (changed) await writeLockfile(lockfilePath, { lockfileVersion: 1, resources });
  const pinned = loader.pinned.size;
  io.stdout(
    `${displayPath(lockfilePath, io.cwd)}: ${
      pinned === 0 ? 'nothing new to pin' : `pinned ${plural(pinned, 'resource')}`
    }\n`,
  );
  return result.valid ? EXIT_OK : EXIT_INVALID;
}

async function migrate(file: string, values: Values, io: Io): Promise<number> {
  const migration = await migrateModel(entryUri(file, io), loadOptions(values, io));
  for (const diagnostic of [...migration.model.diagnostics, ...migration.diagnostics]) {
    io.stdout(`${formatDiagnostic(diagnostic, io.cwd)}\n`);
  }
  if (!migration.model.valid) {
    io.stdout(`${file}: ${summary(migration.model)}; nothing was migrated\n`);
    return EXIT_INVALID;
  }
  for (const [uri, content] of migration.documents) {
    const path = fileURLToPath(uri);
    await writeFile(path, content);
    io.stdout(`${displayPath(path, io.cwd)}: migrated to version ${SPEC_VERSION}\n`);
  }
  if (migration.documents.size === 0 && migration.diagnostics.length === 0) {
    io.stdout(
      `${file}: version ${migration.from ?? SPEC_VERSION} is read as it is, nothing to migrate\n`,
    );
  }
  return EXIT_OK;
}

async function exportModel(file: string, values: Values, io: Io): Promise<number> {
  const formats = Object.keys(EXPORTERS).join(', ');
  if (values.format === undefined) throw new UsageError(`export needs --format: ${formats}`);
  const exporter = EXPORTERS[values.format];
  if (!exporter) {
    throw new UsageError(
      `there is no export format "${values.format}"; the formats are ${formats}`,
    );
  }
  let query: string | undefined;
  if (values.query !== undefined) {
    if (!exporter.options?.includes('query')) {
      throw new UsageError(`${exporter.name} does not take --query`);
    }
    query = values.query.trimStart().startsWith('{')
      ? values.query
      : await readFile(resolvePath(io.cwd, values.query), 'utf8');
  }
  const result = await loadModel(entryUri(file, io), loadOptions(values, io));
  reportProblems(result.diagnostics, io);
  if (!result.valid || !result.normalized) return EXIT_INVALID;
  if (query !== undefined) {
    const problems = parseQuery(query, String(result.normalized['oecm'])).problems;
    if (problems.length > 0) throw new UsageError(`--query: ${problems.join('; ')}`);
  }
  const exported = exporter.export(result, query === undefined ? {} : { query });
  reportProblems(exported.diagnostics, io);
  if (exported.diagnostics.some((diagnostic) => diagnostic.severity === 'error')) {
    return EXIT_INVALID;
  }
  if (values.strict && result.diagnostics.length + exported.diagnostics.length > 0) {
    io.stderr('oecm: --strict: there are warnings, so nothing is written\n');
    return EXIT_INVALID;
  }
  if (values.output === undefined) {
    if (exported.files.length !== 1) {
      throw new UsageError(
        `${exporter.name} gives ${plural(exported.files.length, 'file')} for this model; give a directory with -o`,
      );
    }
    io.stdout(exported.files[0]!.content);
    return EXIT_OK;
  }
  const directory = resolvePath(io.cwd, values.output);
  for (const exportedFile of exported.files) {
    const path = resolvePath(directory, exportedFile.path);
    const inside = relative(directory, path);
    if (inside === '' || inside.startsWith('..') || isAbsolute(inside)) {
      throw new Error(
        `the exporter gave a path outside the output directory: ${exportedFile.path}`,
      );
    }
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, exportedFile.content);
  }
  return EXIT_OK;
}

async function reliability(file: string, values: Values, io: Io): Promise<number> {
  const format = values.format ?? 'text';
  if (format !== 'text' && format !== 'json') {
    throw new UsageError(`reliability writes text or json, not "${format}"`);
  }
  const at = values.at === undefined ? undefined : new Date(values.at);
  if (at !== undefined && Number.isNaN(at.getTime())) {
    throw new UsageError(
      `--at needs a date and time, such as 2026-06-01T00:00:00Z, not "${values.at}"`,
    );
  }
  const result = await loadModel(entryUri(file, io), loadOptions(values, io));
  reportProblems(result.diagnostics, io);
  if (!result.valid || !result.normalized) return EXIT_INVALID;
  const assessed = assessReliability(result, at === undefined ? {} : { at });
  if (format === 'json') {
    io.stdout(`${JSON.stringify({ entities: assessed }, null, 2)}\n`);
    return EXIT_OK;
  }
  for (const item of assessed) io.stdout(describeReliability(item));
  const contradicted = assessed.filter((item) => item.contradictions.length > 0).length;
  io.stdout(
    `${file}: ${plural(assessed.length, 'entity', 'entities')} with knowledge, ${contradicted} with contradictions\n`,
  );
  return EXIT_OK;
}

/** "id: 0.85 from 2 citations", then a line for each member that sources disagree on. */
function describeReliability(item: EntityReliability): string {
  const how = item.given
    ? 'given'
    : item.citations > 0
      ? `from ${plural(item.citations, 'citation')} of ${plural(item.sources, 'source')}`
      : 'no citations';
  const lines = [`${item.id}: ${item.reliability ?? 'unknown'}, ${how}`];
  for (const contradiction of item.contradictions) {
    const claimed = contradiction.claimed.map(json).join(', ');
    lines.push(
      `  ${contradiction.member}: ${json(contradiction.value)}; sources also say ${claimed}`,
    );
  }
  return `${lines.join('\n')}\n`;
}

function json(value: unknown): string {
  return value === undefined ? 'nothing' : JSON.stringify(value);
}

async function indexModel(file: string, values: Values, io: Io): Promise<number> {
  const uri = entryUri(file, io);
  const result = await loadModel(uri, loadOptions(values, io));
  reportProblems(result.diagnostics, io);
  if (!result.valid || !result.normalized) return EXIT_INVALID;
  // Without --output, the references are from the directory of the model, where it belongs.
  const indexUri =
    values.output === undefined
      ? new URL(INDEX_NAME, uri).href
      : pathToFileURL(resolvePath(io.cwd, values.output)).href;
  await output(`${JSON.stringify(buildIndex(result, indexUri), null, 2)}\n`, values, io);
  return EXIT_OK;
}

async function getEntities(
  file: string,
  ids: readonly string[],
  values: Values,
  io: Io,
): Promise<number> {
  const format = outputFormat(values, 'json');
  const depth = values.depth === undefined ? 0 : Number(values.depth);
  if (!Number.isInteger(depth) || depth < 0) {
    throw new UsageError(`--depth needs a whole number, not "${values.depth}"`);
  }
  const path = resolvePath(io.cwd, file);
  const indexUri = pathToFileURL(path).href;
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    io.stderr(`oecm: cannot read the index ${file}: ${(error as Error).message}\n`);
    return EXIT_INVALID;
  }
  const parsed = parseIndex(text, indexUri);
  reportProblems(parsed.diagnostics, io);
  if (!parsed.index) return EXIT_INVALID;
  const options = loadOptions(values, io);
  for (const pointer of values.select ?? []) {
    if (!/^(\/|$)/.test(pointer)) {
      throw new UsageError(`--select needs a JSON Pointer, such as /description, not "${pointer}"`);
    }
  }
  const read = await loadEntities(parsed.index, indexUri, ids, {
    depth,
    ...(values.select ? { select: values.select } : {}),
    ...(options.roots ? { roots: options.roots } : {}),
    ...(options.allowedHosts ? { allowedHosts: options.allowedHosts } : {}),
    ...(options.lockfile ? { lockfile: options.lockfile } : {}),
    ...(options.offline ? { offline: true } : {}),
    ...(io.fetch ? { fetch: io.fetch } : {}),
  });
  reportProblems(read.diagnostics, io);
  if (!read.valid) return EXIT_INVALID;
  io.stdout(serialize(entitiesForm(read.entities), format));
  return EXIT_OK;
}

function outputFormat(values: Values, fallback: OutputFormat): OutputFormat {
  const format =
    values.format ??
    (values.output && /\.ya?ml$/i.test(values.output)
      ? 'yaml'
      : values.output && extname(values.output).toLowerCase() === '.json'
        ? 'json'
        : fallback);
  if (format !== 'json' && format !== 'yaml') {
    throw new UsageError(`the output format is json or yaml, not "${format}"`);
  }
  return format;
}

async function output(text: string, values: Values, io: Io): Promise<void> {
  if (values.output === undefined) {
    io.stdout(text.endsWith('\n') ? text : `${text}\n`);
    return;
  }
  const path = resolvePath(io.cwd, values.output);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}

function reportProblems(diagnostics: readonly Diagnostic[], io: Io): void {
  for (const diagnostic of diagnostics) io.stderr(`${formatDiagnostic(diagnostic, io.cwd)}\n`);
}

/** "file:line:column: severity code: message", with related locations as notes. */
export function formatDiagnostic(diagnostic: Diagnostic, cwd: string): string {
  const lines = [
    `${formatLocation(diagnostic.location, cwd)}: ${diagnostic.severity} ${diagnostic.code}: ${diagnostic.message}`,
  ];
  for (const related of diagnostic.related ?? []) {
    lines.push(`  ${formatLocation(related.location, cwd)}: note: ${related.message}`);
  }
  return lines.join('\n');
}

function formatLocation(location: Location | undefined, cwd: string): string {
  if (!location || location.uri === '') return '<model>';
  const file = location.uri.startsWith('file:')
    ? displayPath(fileURLToPath(location.uri), cwd)
    : location.uri;
  return location.line === undefined ? file : `${file}:${location.line}:${location.column ?? 1}`;
}

function displayPath(path: string, cwd: string): string {
  return relative(cwd, path) || '.';
}
