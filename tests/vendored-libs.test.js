/* global process */
// lib/ is what users get: it must be built from the installed versions, or a dependency update never reaches them.
import { describe, it, expect } from 'vitest';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { delimiter, resolve } from 'node:path';

const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'));
const vendored = Object.entries(scripts).filter(([name]) => name.startsWith('vendor:'));
const env = { ...process.env, PATH: `${resolve('node_modules/.bin')}${delimiter}${process.env.PATH}` };
const unix = (text) => text.replace(/\r\n/g, '\n');

describe('vendored libraries', () => {
  it.each(vendored)('%s matches the installed package (else run: npm run %s)', (name, command) => {
    const file = /--outfile=(\S+)/.exec(command)[1];
    const built = execSync(`${command.replace(/ --outfile=\S+/, '')} --log-level=error`, { env, maxBuffer: 64 * 1024 * 1024 }).toString();
    expect(unix(readFileSync(file, 'utf8')) === unix(built)).toBe(true);
  });
});

// A peer range that stops short of the installed version makes `npm i <anything>` fail, which is how a deploy broke.
describe('peer ranges', () => {
  const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
  const major = json('node_modules/fhirpath/package.json').version.split('.')[0];

  it('fhir-structuremap-js accepts the installed fhirpath', () => {
    expect(json('node_modules/fhir-structuremap-js/package.json').peerDependencies.fhirpath).toContain(`^${major}.`);
  });
});
