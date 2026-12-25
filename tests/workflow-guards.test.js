// Workflows that act without a person: what Dependabot may merge alone, and who approves the proxy deploy.
import { describe, it, expect } from 'vitest';
import { readFileSync, mkdtempSync, writeFileSync, chmodSync, existsSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';

const read = (name) => readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

describe('dependabot auto-merge', () => {
  const wf = read('dependabot-automerge.yml');
  const script = wf.slice(wf.indexOf('run: |\n') + 'run: |\n'.length).replace(/^ {10}/gm, '');
  const tooling = wf.match(/TOOLING: "([^"]+)"/)[1];

  // Runs the step's script with a stub `gh`; true when it asked for auto-merge.
  const merges = (UPDATE_TYPE, ECOSYSTEM, NAMES) => {
    const dir = mkdtempSync(join(tmpdir(), 'automerge-'));
    try {
      writeFileSync(join(dir, 'gh'), '#!/bin/sh\necho "$@" > "$(dirname "$0")/called"\n');
      chmodSync(join(dir, 'gh'), 0o755);
      execFileSync('bash', ['-e', '-c', script], {
        env: { PATH: `${dir}:${process.env.PATH}`, UPDATE_TYPE, ECOSYSTEM, NAMES, TOOLING: tooling, PR_URL: 'url' },
      });
      return existsSync(join(dir, 'called'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const patch = 'version-update:semver-patch';

  it('lists nothing that is built into the product', () => {
    const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    const shipped = Object.entries(scripts)
      .filter(([name]) => name.startsWith('vendor:'))
      .map(([, command]) => command.match(/node_modules\/((?:@[^/]+\/)?[^/ ]+)/)[1]);
    expect(shipped.length).toBeGreaterThan(5);
    expect(tooling.split(' ').filter((name) => [...shipped, 'esbuild', 'buffer', 'events'].includes(name))).toEqual([]);
  });

  it.skipIf(process.platform === 'win32')('merges a patch or minor update of npm tooling', () => {
    expect(merges(patch, 'npm_and_yarn', 'eslint')).toBe(true);
    expect(merges('version-update:semver-minor', 'npm_and_yarn', 'vitest, @vitest/coverage-v8')).toBe(true);
  });

  it.skipIf(process.platform === 'win32').each([
    ['an action, patch', patch, 'github_actions', 'actions/checkout'],
    ['an action named like tooling', patch, 'github_actions', 'eslint'],
    ['a shipped library', patch, 'npm_and_yarn', 'fhirpath'],
    ['tooling grouped with a library', patch, 'npm_and_yarn', 'eslint, marked'],
    ['a major update', 'version-update:semver-major', 'npm_and_yarn', 'eslint'],
    ['no names', patch, 'npm_and_yarn', ''],
  ])('leaves %s for a person', (_, type, ecosystem, names) => {
    expect(merges(type, ecosystem, names)).toBe(false);
  });
});

describe('CORS proxy deploy', () => {
  it('runs in the environment that asks for approval, and a newer run replaces a waiting one', () => {
    const wf = read('deploy-cors-proxy.yml');
    expect(wf).toMatch(/^ {4}environment: cors-proxy$/m);
    expect(wf).toContain('\nconcurrency:\n  group: cors-proxy\n  cancel-in-progress: true\n');
  });
});
