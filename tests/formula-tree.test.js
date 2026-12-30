// The expression tree is shared by the formats, so it may not depend on any of them.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';

const DIR = 'js/fhir/converters/formula';

describe('the shared expression tree', () => {
  it.each(readdirSync(DIR))('%s imports nothing of a format', (file) => {
    const paths = [...readFileSync(`${DIR}/${file}`, 'utf8').matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    expect(paths.filter((p) => /^\.\.\/[^.]/.test(p))).toEqual([]);
  });
});
