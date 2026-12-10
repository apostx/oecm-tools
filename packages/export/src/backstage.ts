// Backstage Software Catalog: catalog-info.yaml with Domain, System, Component, Resource, Group and
// User entities (backstage.io/v1alpha1). spec/formats/backstage.md has the coverage matrix.

import { stringify } from 'yaml';
import type { Exporter } from './index.ts';
import { compare, list, record, splitId, text, texts, View, type Json } from './view.ts';

const API_VERSION = 'backstage.io/v1alpha1';

const KINDS: Record<string, string> = {
  domain: 'Domain',
  system: 'System',
  component: 'Component',
  resource: 'Resource',
  group: 'Group',
  person: 'User',
};
const KIND_ORDER = Object.values(KINDS);

const LIFECYCLES: Record<string, string> = { active: 'production' };

// The syntax rules of @backstage/catalog-model (KubernetesValidatorFunctions, makeValidator).
const OBJECT_NAME = /^([A-Za-z0-9][-A-Za-z0-9_.]*)?[A-Za-z0-9]$/;
const DNS_LABEL = /^[a-z0-9]+(?:-+[a-z0-9]+)*$/;
const TAG = /^[a-z0-9:+#]+(?:-[a-z0-9:+#]+)*$/;

function isObjectName(value: string): boolean {
  return value.length <= 63 && OBJECT_NAME.test(value);
}

function isDnsLabel(value: string): boolean {
  return value.length <= 63 && DNS_LABEL.test(value);
}

/** A label or annotation key: a name, optionally after a DNS subdomain and "/". */
function isKey(key: string): boolean {
  const parts = key.split('/');
  if (parts.length === 1) return isObjectName(key);
  const [prefix = '', name = ''] = parts;
  return (
    parts.length === 2 &&
    prefix.length <= 253 &&
    prefix.split('.').every(isDnsLabel) &&
    isObjectName(name)
  );
}

export const backstage: Exporter = {
  id: 'backstage',
  name: 'Backstage Software Catalog',
  target: 'backstage.io/v1alpha1, @backstage/catalog-model 1.10',
  export(result) {
    const view = new View(result);
    view.checkBlocks('backstage', 'Backstage', (type) =>
      type !== undefined && KINDS[type] ? ['annotations', 'labels'] : [],
    );
    const entities = new BackstageWriter(view).write();
    const content = entities.map((entity) => stringify(entity, { lineWidth: 0 })).join('---\n');
    return { files: [{ path: 'catalog-info.yaml', content }], diagnostics: view.diagnostics };
  },
};

class BackstageWriter {
  readonly #view: View;
  readonly #namespaces = new Map<string, string>();

  constructor(view: View) {
    this.#view = view;
  }

  write(): Json[] {
    const view = this.#view;
    this.#checkNamespaces();
    const entities: Json[] = [];
    for (const [id, domain] of view.all('domains')) {
      entities.push(
        this.#entity('Domain', id, domain, {
          owner: this.#owner(id, domain),
          subdomainOf: this.#ref(domain['parent']),
          type: text(domain['kind']),
        }),
      );
    }
    for (const [id, system] of view.all('systems')) {
      entities.push(
        this.#entity('System', id, system, {
          owner: this.#owner(id, system),
          domain: this.#ref(system['domain']),
          type: text(system['kind']),
        }),
      );
    }
    for (const [id, component] of view.all('components')) {
      entities.push(
        this.#entity('Component', id, component, {
          type: this.#required(id, component, 'kind', 'a type'),
          lifecycle: lifecycle(component),
          owner: this.#owner(id, component),
          system: this.#ref(this.#systemOf(id)),
          subcomponentOf: this.#ref(component['parent']),
          dependsOn: this.#dependencies(id),
        }),
      );
    }
    for (const [id, resource] of view.all('resources')) {
      entities.push(
        this.#entity('Resource', id, resource, {
          type: this.#required(id, resource, 'kind', 'a type'),
          owner: this.#owner(id, resource),
          system: this.#ref(resource['system']),
          dependsOn: this.#dependencies(id),
        }),
      );
    }
    const people = view.all('people');
    const groups = view.all('groups');
    for (const [id, group] of groups) {
      entities.push(
        this.#entity('Group', id, group, {
          type: this.#required(id, group, 'kind', 'a type'),
          profile: profile(group),
          parent: this.#ref(group['parent']),
          children: groups
            .filter(([, other]) => other['parent'] === id)
            .map(([child]) => this.#ref(child)!),
          members: people
            .filter(([, person]) => texts(person['memberOf']).includes(id))
            .map(([person]) => this.#ref(person)!),
        }),
      );
    }
    for (const [id, person] of people) {
      entities.push(
        this.#entity('User', id, person, {
          profile: profile(person),
          memberOf: texts(person['memberOf']).map((group) => this.#ref(group)!),
        }),
      );
    }
    return entities.sort(
      (a, b) =>
        KIND_ORDER.indexOf(String(a['kind'])) - KIND_ORDER.indexOf(String(b['kind'])) ||
        compare(namespaceOf(a), namespaceOf(b)) ||
        compare(nameOf(a), nameOf(b)),
    );
  }

  #entity(kind: string, id: string, entity: Json, spec: Json): Json {
    const { namespace, localId } = splitId(id);
    const block = record(record(entity['formats'])?.['backstage']) ?? {};
    const annotations = { ...this.#annotations(entity), ...record(block['annotations']) };
    const metadata = compact({
      name: localId,
      namespace: namespace === undefined ? undefined : this.#namespaces.get(namespace),
      title: text(entity['name']),
      description: text(entity['summary']) ?? text(entity['description']),
      labels: this.#keyed(id, record(block['labels']), 'label'),
      annotations: this.#keyed(id, annotations, 'annotation'),
      tags: this.#tags(id, entity),
      links: list(entity['links']).map((link) =>
        compact({
          url: text(link['url']),
          title: text(link['title']),
          icon: text(record(record(link['formats'])?.['backstage'])?.['icon']),
          type: text(link['type']),
        }),
      ),
    });
    return { apiVersion: API_VERSION, kind, metadata, spec: compact(spec) };
  }

  #annotations(entity: Json): Json {
    const source = record(entity['source']);
    const repository = source ? this.#view.get(String(source['repository'])) : undefined;
    const url = text(repository?.['url']);
    if (!source || !url) return {};
    const path = text(source['path']);
    const revision = text(source['revision']) ?? text(repository?.['defaultBranch']) ?? 'HEAD';
    const location =
      path === undefined ? `${url}/` : `${url.replace(/\/$/, '')}/tree/${revision}/${path}/`;
    return { 'backstage.io/source-location': `url:${location}` };
  }

  /** Labels or annotations, sorted by key, without the ones Backstage refuses. */
  #keyed(id: string, entries: Json | undefined, what: 'label' | 'annotation'): Json | undefined {
    const result: Json = {};
    for (const [key, value] of Object.entries(entries ?? {}).sort(([a], [b]) => compare(a, b))) {
      if (!isKey(key)) {
        const message = `the ${what} key "${key}" cannot be a Backstage ${what} key`;
        this.#view.report('export-invalid-name', message, id, 'formats');
      } else if (what === 'label' && value !== '' && !isObjectName(String(value))) {
        const message = `the value of the label "${key}" cannot be a Backstage label value`;
        this.#view.report('export-invalid-name', message, id, 'formats');
      } else {
        result[key] = value;
      }
    }
    return Object.keys(result).length > 0 ? result : undefined;
  }

  #tags(id: string, entity: Json): string[] | undefined {
    const tags: string[] = [];
    for (const tag of texts(entity['tags'])) {
      const converted = tag
        .toLowerCase()
        .replace(/[^a-z0-9:+#]+/g, '-')
        .replace(/^-+|-+$/g, '');
      if (!TAG.test(converted) || converted.length > 63) {
        this.#view.report(
          'export-invalid-name',
          `the tag "${tag}" cannot be a Backstage tag`,
          id,
          'tags',
        );
      } else if (!tags.includes(converted)) {
        tags.push(converted);
      }
    }
    return tags;
  }

  /**
   * Namespaces become Backstage namespaces, which are DNS labels: "." and "_" become "-". The
   * namespace syntax makes every result a DNS label, but two namespaces can become the same.
   */
  #checkNamespaces(): void {
    const taken = new Map<string, string>([['default', '']]);
    for (const id of this.#view.ids()) {
      const { namespace } = splitId(id);
      if (namespace === undefined || this.#namespaces.has(namespace)) continue;
      const converted = namespace.replace(/[._]/g, '-');
      this.#namespaces.set(namespace, converted);
      const other = taken.get(converted);
      if (other !== undefined) {
        const owner = other === '' ? 'holds the root namespace' : `"${other}" also becomes`;
        const message = `the namespace "${namespace}" becomes the Backstage namespace "${converted}", which ${owner}`;
        this.#view.report('export-invalid-name', message, id);
      } else {
        taken.set(converted, namespace);
      }
    }
  }

  /** An entity reference, such as "component:orders/orders-api". */
  #ref(id: unknown): string | undefined {
    if (typeof id !== 'string') return undefined;
    const kind = KINDS[this.#view.type(id) ?? ''];
    if (!kind) return undefined;
    const { namespace, localId } = splitId(id);
    const target =
      namespace === undefined ? 'default' : (this.#namespaces.get(namespace) ?? namespace);
    return `${kind.toLowerCase()}:${target}/${localId}`;
  }

  /** The owner; inner modules and nested resources inherit it from their parents and systems. */
  #owner(id: string, entity: Json): string | undefined {
    for (let current: Json | undefined = entity; current;) {
      const owner = this.#ref(current['owner']);
      if (owner) return owner;
      const next: string | undefined = text(current['parent']) ?? text(current['system']);
      current = next === undefined ? undefined : this.#view.get(next);
    }
    this.#view.report(
      'export-missing-member',
      'Backstage needs an owner for this entity',
      id,
      'owner',
    );
    return undefined;
  }

  #required(id: string, entity: Json, member: string, what: string): string | undefined {
    const value = text(entity[member]);
    if (value === undefined) {
      this.#view.report(
        'export-missing-member',
        `Backstage needs ${what}: set "${member}"`,
        id,
        member,
      );
    }
    return value;
  }

  /** The system of a component, or of the component it is an inner module of. */
  #systemOf(id: string): string | undefined {
    for (let current = this.#view.get(id); current;) {
      const system = text(current['system']);
      if (system) return system;
      const parent = text(current['parent']);
      current = parent === undefined ? undefined : this.#view.get(parent);
    }
    return undefined;
  }

  /** What an entity depends on: interaction targets, the resources it runs on, depends-on links. */
  #dependencies(id: string): string[] {
    const view = this.#view;
    const targets: unknown[] = [];
    for (const [, interaction] of view.all('interactions')) {
      if (interaction['source'] !== id) continue;
      const target = String(interaction['target']);
      targets.push(view.type(target) === 'interface' ? view.get(target)?.['provider'] : target);
    }
    for (const [, deployment] of view.all('deployments')) {
      if (deployment['component'] === id) targets.push(...texts(deployment['resources']));
    }
    if (view.type(id) === 'resource') targets.push(view.get(id)?.['parent']);
    for (const [, relationship] of view.all('relationships')) {
      if (relationship['source'] === id && relationship['type'] === 'depends-on') {
        targets.push(relationship['target']);
      }
    }
    const refs = targets
      .filter((target) => target !== id && view.type(String(target)) !== 'actor')
      .map((target) => this.#ref(target))
      .filter((ref): ref is string => ref !== undefined);
    return [...new Set(refs)].sort(compare);
  }
}

function lifecycle(entity: Json): string {
  const value = text(entity['lifecycle']) ?? 'active';
  return LIFECYCLES[value] ?? value;
}

function profile(entity: Json): Json | undefined {
  const result = compact({
    displayName: text(entity['name']),
    email: text(entity['email']),
    picture: text(entity['picture']),
  });
  return Object.keys(result).length > 0 ? result : undefined;
}

/** Drops undefined members and empty lists, keeping the order of the others. */
function compact(value: Json): Json {
  const result: Json = {};
  for (const [key, member] of Object.entries(value)) {
    if (member === undefined) continue;
    if (Array.isArray(member) && member.length === 0 && key !== 'children' && key !== 'memberOf') {
      continue;
    }
    result[key] = member;
  }
  return result;
}

function namespaceOf(entity: Json): string {
  return String(record(entity['metadata'])?.['namespace'] ?? 'default');
}

function nameOf(entity: Json): string {
  return String(record(entity['metadata'])?.['name']);
}
