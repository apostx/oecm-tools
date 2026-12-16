// Documents: the content of each document of the model, unchanged, in a file of its own whose
// name says its format, so that the viewers of the format open it, such as Swagger UI for an
// OpenAPI document. spec/formats/documents.md has the file names.

import type { Exporter } from './index.ts';
import { splitId, text, View } from './view.ts';

/** The ending of the file of a document of each format, for JSON content and for other content. */
const FORMATS: Readonly<Record<string, { json?: string; other: string }>> = {
  openapi: { json: '.openapi.json', other: '.openapi.yaml' },
  asyncapi: { json: '.asyncapi.json', other: '.asyncapi.yaml' },
  'json-schema': { json: '.schema.json', other: '.schema.yaml' },
  avro: { json: '.avsc', other: '.avdl' },
  graphql: { json: '.graphql.json', other: '.graphql' },
  protobuf: { other: '.proto' },
  wsdl: { other: '.wsdl' },
  markdown: { other: '.md' },
};

/** The ending of the file of a document of another format, by the start of its media type. */
const MEDIA_TYPES: ReadonlyArray<[RegExp, string]> = [
  [/^application\/([\w.+-]+\+)?json\b/, '.json'],
  [/^(application|text)\/([\w.+-]+\+)?yaml\b/, '.yaml'],
  [/^(application|text)\/([\w.+-]+\+)?xml\b/, '.xml'],
  [/^text\/markdown\b/, '.md'],
  [/^text\/html\b/, '.html'],
  [/^text\/csv\b/, '.csv'],
];

export const documents: Exporter = {
  id: 'documents',
  name: 'Documents',
  target: 'The documents of the model, each in its own format',
  export(result) {
    const view = new View(result);
    const files = view.all('documents').flatMap(([id, document]) => {
      const content = text(document['content']);
      if (content === undefined) return [];
      const { namespace, localId } = splitId(id);
      const ending = endingOf(text(document['format']), text(document['mediaType']), content);
      return [
        { path: `${namespace === undefined ? '' : `${namespace}/`}${localId}${ending}`, content },
      ];
    });
    return { files, diagnostics: view.diagnostics };
  },
};

/** The ending of the file of a document: by its format, else its media type, else `.txt`. */
function endingOf(format: string | undefined, mediaType: string | undefined, content: string) {
  const json = mediaType === undefined ? /^\s*[{[]/.test(content) : /json\b/.test(mediaType);
  const known = format === undefined ? undefined : FORMATS[format.toLowerCase()];
  if (known !== undefined) {
    // An Avro protocol in JSON has `protocol`; a schema does not.
    if (format === 'avro' && json) return /"protocol"\s*:/.test(content) ? '.avpr' : '.avsc';
    return (json ? known.json : undefined) ?? known.other;
  }
  const type = mediaType?.toLowerCase();
  for (const [pattern, ending] of MEDIA_TYPES)
    if (type !== undefined && pattern.test(type)) return ending;
  return json ? '.json' : '.txt';
}
