// Run with: node --test scripts/publish-npm.test.mjs
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { decide, main, npmVersions, releaseVersion, STAGE_PLACEHOLDER, trustCommand } from './publish-npm.mjs';

const FRONTEND = '@runtimeconditions/plugin-runtime-conditions';
const BACKEND = '@runtimeconditions/plugin-runtime-conditions-backend';

function checkout(frontend = '0.1.0', backend = '0.1.0') {
  const root = mkdtempSync(join(tmpdir(), 'publish-npm-'));
  mkdirSync(join(root, 'backend'));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: FRONTEND, version: frontend }));
  writeFileSync(join(root, 'backend/package.json'), JSON.stringify({ name: BACKEND, version: backend }));
  return root;
}

/** A fake command runner: npm view answers from `registry`, every other command is recorded. */
function runner(registry, { failPublish = new Set() } = {}) {
  const calls = [];
  const run = (command, args) => {
    if (args[0] === 'view') {
      const versions = registry[args[1]];
      if (versions === undefined) throw Object.assign(new Error('not found'), { stderr: 'npm error code E404' });
      return JSON.stringify(versions);
    }
    calls.push(`${command} ${args.join(' ')}`);
    if (args[0] === 'publish' && failPublish.size) {
      const name = [...failPublish][0];
      failPublish.delete(name);
      throw new Error('E403');
    }
    return '';
  };
  return { run, calls };
}

test('both packages must share a real version', () => {
  assert.equal(releaseVersion([{ version: '0.2.0' }, { version: '0.2.0' }]), '0.2.0');
  assert.throws(() => releaseVersion([{ version: '0.2.0' }, { version: '0.3.0' }]), /different versions/);
  assert.throws(() => releaseVersion([{ version: '0.0.0' }, { version: '0.0.0' }]), /not a release/);
});

test('each package gets the right action', () => {
  assert.equal(decide('0.1.0', null), 'stage');
  assert.equal(decide('0.1.0', [STAGE_PLACEHOLDER]), 'waiting');
  assert.equal(decide('0.1.0', ['0.1.0']), 'skip');
  assert.equal(decide('0.2.0', [STAGE_PLACEHOLDER, '0.1.0']), 'publish');
});

test('a missing package reads as null and other npm errors stop', () => {
  assert.equal(npmVersions('x', runner({}).run), null);
  const broken = () => {
    throw Object.assign(new Error('boom'), { stderr: 'network down' });
  };
  assert.throws(() => npmVersions('x', broken), /could not read x from npm/);
});

test('a dry run builds and checks but never publishes', () => {
  const { run, calls } = runner({});
  const result = main([], checkout(), run, {});
  assert.equal(result.released, false);
  assert.ok(calls.includes('npm run build'));
  assert.ok(!calls.some(call => call.includes('publish')));
});

test('a first release is staged with the stage token, and nothing runs without it', () => {
  assert.throws(() => main(['--execute'], checkout(), runner({}).run, {}), /NPM_STAGE_TOKEN secret, which is not set/);
  const { run, calls } = runner({});
  const result = main(['--execute'], checkout(), run, { NPM_STAGE_TOKEN: 'stage-token' });
  assert.equal(calls.filter(call => call === 'npm stage publish --access public').length, 2);
  assert.equal(result.released, true);
});

test('later releases publish, and versions already out are skipped', () => {
  const { run, calls } = runner({ [FRONTEND]: ['0.1.0'], [BACKEND]: ['0.1.0', '0.2.0'] });
  main(['--execute'], checkout('0.2.0', '0.2.0'), run, {});
  assert.equal(calls.filter(call => call === 'npm publish --access public').length, 1);
});

test('a staged first release waiting for approval is skipped', () => {
  const { run, calls } = runner({ [FRONTEND]: [STAGE_PLACEHOLDER], [BACKEND]: [STAGE_PLACEHOLDER] });
  const result = main(['--execute'], checkout(), run, {});
  assert.equal(result.released, false);
  assert.ok(!calls.some(call => call.includes('publish')));
});

test('a refused publish explains the trust command', () => {
  const registry = { [FRONTEND]: ['0.1.0'], [BACKEND]: ['0.1.0'] };
  const { run } = runner(registry, { failPublish: new Set([FRONTEND]) });
  assert.throws(() => main(['--execute'], checkout('0.2.0', '0.2.0'), run, {}), /E403/);
  assert.match(trustCommand([FRONTEND]), /npm trust github @runtimeconditions\/plugin-runtime-conditions --file publish-npm.yml/);
});
