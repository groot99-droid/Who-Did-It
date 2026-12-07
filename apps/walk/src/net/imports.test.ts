import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The walk's build bundles `@wdi/content`'s data files (`@wdi/content/data/*.json`), never the package itself, whose
// root resolves to a build the walk's CI does not make (it would also bring zod and every schema into the page).
const SRC = new URL('..', import.meta.url).pathname;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') && !p.endsWith('.test.ts') ? [p] : [];
  });
}

describe("the walk's imports of the content package", () => {
  it('reads only its data files', () => {
    const roots = files(SRC).filter((f) => /from '@wdi\/content'/.test(readFileSync(f, 'utf8')));
    expect(roots).toEqual([]);
  });
});
