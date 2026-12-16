// JSON Pointer (RFC 6901) and its URI fragment form.

export class PointerSyntaxError extends Error {}

/** Splits a JSON Pointer into unescaped reference tokens. The empty pointer gives no tokens. */
export function parsePointer(pointer: string): string[] {
  if (pointer === '') return [];
  if (!pointer.startsWith('/')) {
    throw new PointerSyntaxError(`JSON Pointer "${pointer}" must be empty or start with "/"`);
  }
  return pointer
    .slice(1)
    .split('/')
    .map((token) => {
      if (/~[^01]|~$/.test(token)) {
        throw new PointerSyntaxError(`JSON Pointer "${pointer}" has an invalid escape`);
      }
      return token.replace(/~1/g, '/').replace(/~0/g, '~');
    });
}

export function escapeToken(token: string): string {
  return token.replace(/~/g, '~0').replace(/\//g, '~1');
}

export function formatPointer(tokens: readonly (string | number)[]): string {
  return tokens.map((token) => `/${escapeToken(String(token))}`).join('');
}

/** Turns the fragment of a URI (without "#") into a JSON Pointer by percent-decoding it. */
export function fragmentToPointer(fragment: string): string {
  try {
    return decodeURIComponent(fragment);
  } catch {
    throw new PointerSyntaxError(`URI fragment "${fragment}" is not valid percent-encoding`);
  }
}

/** Whether `pointer` equals `prefix` or lies below it. */
export function isWithin(pointer: string, prefix: string): boolean {
  return pointer === prefix || pointer.startsWith(`${prefix}/`);
}
