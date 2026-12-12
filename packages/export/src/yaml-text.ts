// YAML text that YAML 1.1 and 1.2 parsers read the same way: strings that either version would
// read as something else, such as yes, 2024-01-01 or 0o17, are quoted.

import { Document, parse, visit } from 'yaml';

/** Whether a YAML version reads a plain scalar as other than this string. */
function ambiguous(value: string): boolean {
  if (value.includes('\n')) return false; // written as a block scalar
  try {
    return parse(value, { version: '1.1' }) !== value || parse(value, { version: '1.2' }) !== value;
  } catch {
    return true;
  }
}

export function yamlText(value: unknown): string {
  // Objects that appear twice are written twice, not as anchors and aliases.
  const document = new Document(value, { aliasDuplicateObjects: false });
  visit(document, {
    Scalar(_, node) {
      if (typeof node.value === 'string' && ambiguous(node.value)) node.type = 'QUOTE_DOUBLE';
    },
  });
  return document.toString({ lineWidth: 0 });
}
