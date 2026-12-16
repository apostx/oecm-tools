// OpenLineage: the static lineage of a model as OpenLineage 2-0-2 events, which Marquez loads.
// A DatasetEvent for each data store and table, with their schemas, documentation, owners and
// tags, and a JobEvent for each derivation of a table and for each system or component that reads
// or writes data. spec/formats/openlineage.md has the coverage matrix.

import type { Exporter } from './index.ts';
import { compare, list, record, splitId, text, texts, View, type Json } from './view.ts';

const SPEC = 'https://openlineage.io/spec/2-0-2/OpenLineage.json';
const PRODUCER = 'https://apostx.github.io/open-enterprise-context-model/';
/** The model has no times of events: static lineage holds as long as the model does. */
const EVENT_TIME = '1970-01-01T00:00:00Z';

/** The facets that the export writes, by their key, with the version of their schema. */
const FACETS: Record<string, [string, string]> = {
  documentation: ['1-1-0', 'DocumentationDatasetFacet'],
  schema: ['1-2-0', 'SchemaDatasetFacet'],
  dataSource: ['1-0-1', 'DatasourceDatasetFacet'],
  ownership: ['1-0-1', 'OwnershipDatasetFacet'],
  tags: ['1-0-0', 'TagsDatasetFacet'],
  datasetType: ['1-0-1', 'DatasetTypeDatasetFacet'],
  columnLineage: ['1-2-0', 'ColumnLineageDatasetFacet'],
};
const JOB_FACETS: Record<string, [string, string]> = {
  documentation: ['1-1-0', 'DocumentationJobFacet'],
  ownership: ['1-0-1', 'OwnershipJobFacet'],
  tags: ['1-0-0', 'TagsJobFacet'],
};

function facet(kind: [string, string], members: Json): Json {
  const [version, name] = kind;
  return {
    _producer: PRODUCER,
    _schemaURL: `https://openlineage.io/spec/facets/${version}/${name}.json#/$defs/${name}`,
    ...members,
  };
}

/** A dataset as an event or a job names it. */
interface DatasetRef {
  namespace: string;
  name: string;
}

export const openlineage: Exporter = {
  id: 'openlineage',
  name: 'OpenLineage',
  target: 'OpenLineage 2-0-2 dataset and job events, for Marquez',
  export(result) {
    const view = new View(result);
    const writer = new LineageWriter(view);
    const events = writer.events();
    if (events.length === 0) return { files: [], diagnostics: view.diagnostics };
    return {
      files: [{ path: 'openlineage.json', content: `${JSON.stringify(events, null, 2)}\n` }],
      diagnostics: view.diagnostics,
    };
  },
};

/** The namespace of an entity's identifier, or `default` in the root namespace. */
function namespaceOf(id: string): string {
  return splitId(id).namespace ?? 'default';
}

class LineageWriter {
  readonly #view: View;

  constructor(view: View) {
    this.#view = view;
  }

  /** The dataset of a table: in the namespace of its store, by its schema and name. */
  table(id: string): DatasetRef {
    const table = this.#view.get(id)!;
    const name = text(table['name']) ?? splitId(id).localId;
    const schema = text(table['schema']);
    return {
      namespace: String(table['store']),
      name: schema === undefined ? name : `${schema}.${name}`,
    };
  }

  /** The dataset of a data store as a whole: in the namespace of its identifier. */
  store(id: string): DatasetRef {
    return { namespace: namespaceOf(id), name: id };
  }

  events(): Json[] {
    const events: Json[] = [];
    for (const [id, store] of this.#view.all('dataStores')) {
      events.push(this.#datasetEvent(this.store(id), this.#storeFacets(id, store)));
    }
    for (const [id, table] of this.#view.all('tables')) {
      events.push(this.#datasetEvent(this.table(id), this.#tableFacets(id, table)));
    }
    for (const [id, table] of this.#view.all('tables')) {
      list(table['lineage']).forEach((derivation, index) => {
        events.push(this.#derivation(id, derivation, index));
      });
    }
    events.push(...this.#accesses());
    return events;
  }

  #datasetEvent(dataset: DatasetRef, facets: Json): Json {
    return {
      eventTime: EVENT_TIME,
      producer: PRODUCER,
      schemaURL: `${SPEC}#/$defs/DatasetEvent`,
      dataset: { ...dataset, ...(Object.keys(facets).length === 0 ? {} : { facets }) },
    };
  }

  /** The facets that every entity has: its description, else its summary, owner and tags. */
  #common(entity: Json, kinds: Record<string, [string, string]>): Json {
    const facets: Json = {};
    const description = text(entity['description']) ?? text(entity['summary']);
    if (description !== undefined) {
      facets['documentation'] = facet(kinds['documentation']!, {
        description,
        contentType: 'text/markdown',
      });
    }
    const owner = text(entity['owner']);
    if (owner !== undefined) {
      facets['ownership'] = facet(kinds['ownership']!, {
        owners: [{ name: `${this.#view.type(owner) ?? 'owner'}:${owner}` }],
      });
    }
    const tags = texts(entity['tags']);
    if (tags.length > 0) {
      facets['tags'] = facet(kinds['tags']!, {
        tags: tags.map((tag) => ({ key: tag, value: 'true', source: 'OECM' })),
      });
    }
    return facets;
  }

  #storeFacets(id: string, store: Json): Json {
    const facets = this.#common(store, FACETS);
    facets['dataSource'] = dataSource(this.#view, id);
    facets['datasetType'] = facet(FACETS['datasetType']!, {
      datasetType: 'DATABASE',
      ...(text(store['kind']) === undefined ? {} : { subType: text(store['kind']) }),
    });
    return sorted(facets);
  }

  #tableFacets(id: string, table: Json): Json {
    const facets = this.#common(table, FACETS);
    const store = String(table['store']);
    facets['dataSource'] = dataSource(this.#view, store);
    facets['datasetType'] = facet(FACETS['datasetType']!, {
      datasetType: (text(table['kind']) ?? 'table').toUpperCase(),
    });
    if (Array.isArray(table['columns'])) {
      facets['schema'] = facet(FACETS['schema']!, {
        fields: list(table['columns']).map((column) => schemaField(column, String(column['name']))),
      });
    }
    return sorted(facets);
  }

  /** A job for one derivation: it reads the tables of `from` and writes the table. */
  #derivation(id: string, derivation: Json, index: number): Json {
    const name = `${id}/lineage/${text(derivation['name']) ?? String(index + 1)}`;
    const fields: Json = {};
    const whole: Json[] = [];
    const inputs = new Map<string, DatasetRef>();
    list(derivation['from']).forEach((source, position) => {
      const tableId = String(source['table']);
      const input = this.table(tableId);
      inputs.set(`${input.namespace}\u0000${input.name}`, input);
      const sourceColumns = texts(source['sourceColumns']);
      const columns = texts(source['columns']);
      const inputFields = sourceColumns.map((field) => ({ ...input, field }));
      if (columns.length > 0 && sourceColumns.length === 0) {
        const message =
          'OpenLineage has the lineage of columns from columns, and the source gives no columns';
        this.#view.reportIn('export-left-out', message, id, [
          'lineage',
          index,
          'from',
          position,
          'columns',
        ]);
        return;
      }
      if (columns.length === 0) whole.push(...inputFields);
      for (const column of columns) {
        const field = record(fields[column]) ?? { inputFields: [] };
        field['inputFields'] = [...list(field['inputFields']), ...inputFields];
        fields[column] = field;
      }
    });
    const output: Json = { ...this.table(id) };
    if (Object.keys(fields).length > 0 || whole.length > 0) {
      output['facets'] = {
        columnLineage: facet(FACETS['columnLineage']!, {
          fields,
          ...(whole.length === 0 ? {} : { dataset: whole }),
        }),
      };
    }
    const facets = this.#common(derivation, JOB_FACETS);
    return this.#jobEvent(
      { namespace: namespaceOf(id), name },
      facets,
      [...inputs.values()],
      [output],
    );
  }

  #jobEvent(
    job: DatasetRef,
    facets: Json,
    inputs: DatasetRef[],
    outputs: Array<DatasetRef | Json>,
  ): Json {
    return {
      eventTime: EVENT_TIME,
      producer: PRODUCER,
      schemaURL: `${SPEC}#/$defs/JobEvent`,
      job: { ...job, ...(Object.keys(facets).length === 0 ? {} : { facets: sorted(facets) }) },
      inputs,
      outputs,
    };
  }

  /**
   * A job for each system or component that reads or writes data: by `reads` and `writes`
   * relationships, and by the data accesses of the interactions that it starts.
   */
  #accesses(): Json[] {
    const reads = new Map<string, Map<string, DatasetRef>>();
    const writes = new Map<string, Map<string, DatasetRef>>();
    const add = (
      to: Map<string, Map<string, DatasetRef>>,
      subject: string,
      dataset: DatasetRef,
    ): void => {
      const found = to.get(subject) ?? new Map<string, DatasetRef>();
      found.set(`${dataset.namespace}\u0000${dataset.name}`, dataset);
      to.set(subject, found);
    };
    const datasetOf = (target: string): DatasetRef =>
      this.#view.type(target) === 'table' ? this.table(target) : this.store(target);
    for (const [id, relationship] of this.#view.all('relationships')) {
      const type = relationship['type'];
      if (type !== 'reads' && type !== 'writes') continue;
      const subject = String(relationship['source']);
      add(type === 'reads' ? reads : writes, subject, datasetOf(String(relationship['target'])));
      for (const member of ['name', 'summary', 'description']) {
        if (relationship[member] !== undefined) {
          const message = 'OpenLineage has no texts of what reads or writes a dataset';
          this.#view.report('export-left-out', message, id, member);
        }
      }
    }
    for (const [id, interaction] of this.#view.all('interactions')) {
      const subject = String(interaction['source']);
      list(interaction['dataAccess']).forEach((access, index) => {
        const dataset = this.table(String(access['table']));
        const mode = String(access['mode']);
        if (mode !== 'write') add(reads, subject, dataset);
        if (mode !== 'read') add(writes, subject, dataset);
        for (const member of ['columns', 'description']) {
          if (access[member] !== undefined) {
            const message = `OpenLineage has no ${member === 'columns' ? 'columns' : 'texts'} of what a job reads or writes`;
            this.#view.reportIn('export-left-out', message, id, ['dataAccess', index, member]);
          }
        }
      });
    }
    const subjects = [...new Set([...reads.keys(), ...writes.keys()])].sort(compare);
    const order = (found: Map<string, DatasetRef> | undefined): DatasetRef[] =>
      [...(found?.values() ?? [])].sort((a, b) =>
        compare(`${a.namespace}\u0000${a.name}`, `${b.namespace}\u0000${b.name}`),
      );
    return subjects.map((subject) =>
      this.#jobEvent(
        { namespace: namespaceOf(subject), name: subject },
        this.#common(this.#view.get(subject) ?? {}, JOB_FACETS),
        order(reads.get(subject)),
        order(writes.get(subject)),
      ),
    );
  }
}

/** A field of the schema facet: a column, a field or an item, with its fields at any depth. */
function schemaField(value: Json, name: string): Json {
  const field: Json = { name, type: String(value['type']) };
  const description = text(value['description']);
  if (description !== undefined) field['description'] = description;
  const nested: Json[] = list(value['fields']).map((inner) =>
    schemaField(inner, String(inner['name'])),
  );
  const items = record(value['items']);
  // OpenLineage names the items of an array `_element`.
  if (items !== undefined) nested.push(schemaField(items, '_element'));
  if (nested.length > 0) field['fields'] = nested;
  return field;
}

function sorted(facets: Json): Json {
  return Object.fromEntries(Object.entries(facets).sort(([a], [b]) => compare(a, b)));
}

/**
 * The data source of a store: its name, and as its URI the IRI that PROV-O and SKOS give it, since
 * the model has no addresses of stores; Marquez needs a URI.
 */
function dataSource(view: View, store: string): Json {
  return facet(FACETS['dataSource']!, { name: view.name(store), uri: `urn:oecm:${store}` });
}
