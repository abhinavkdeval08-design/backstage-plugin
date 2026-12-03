// Publishes the frontend and backend plugin packages to npm, the same way the
// extensions repository publishes its TypeScript bindings.
//
//   node scripts/publish-npm.mjs            dry run: build and check, publish nothing
//   node scripts/publish-npm.mjs --execute  real run
//
// Both packages publish the version in their package.json, which must be the
// same. For each package:
//
// - the version is already on npm: skipped, so running again is safe;
// - the package is not on npm yet: its first release is staged with the
//   NPM_STAGE_TOKEN secret, a stage-only token, and a maintainer approves it on
//   npmjs.com under Staged Packages;
// - only the staged placeholder is on npm: the first release still waits for
//   approval, so it is skipped;
// - otherwise: published through npm trusted publishing (OIDC), with no token.
//
// Every package is looked up before anything is published, so a missing token
// stops the run before it has published only one of the two.

import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const PACKAGES = ['.', 'backend'];
export const STAGE_PLACEHOLDER = '0.0.0-stage';
export const STAGE_TOKEN = 'NPM_STAGE_TOKEN';
const WORKFLOW = 'publish-npm.yml';
const REPOSITORY = 'runtimeconditions/backstage-plugin';

export function summarize(message) {
  console.log(message);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${message}\n\n`);
}

export function writeOutput(name, value) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}

export function readPackage(root, dir) {
  const manifest = JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8'));
  return { dir, name: manifest.name, version: manifest.version };
}

/** The version both packages publish. They must agree, and 0.0.0 is not a release. */
export function releaseVersion(packages) {
  const versions = [...new Set(packages.map(item => item.version))];
  if (versions.length !== 1) {
    throw new Error(`the packages have different versions (${versions.join(', ')}); give both the same version`);
  }
  const [version] = versions;
  if (!/^\d+\.\d+\.\d+$/.test(version) || version === '0.0.0') {
    throw new Error(`version ${version} is not a release; set the next version in both package.json files`);
  }
  return version;
}

/** The versions npm lists for a package, or null when the package does not exist. */
export function npmVersions(name, run = execFileSync) {
  try {
    const output = run('npm', ['view', name, 'versions', '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const versions = JSON.parse(output || '[]');
    return Array.isArray(versions) ? versions : [versions];
  } catch (error) {
    if (String(error.stderr ?? '').includes('E404')) return null;
    throw new Error(`could not read ${name} from npm: ${String(error.stderr ?? error.message).trim()}`);
  }
}

/** What a run does with one package: skip it, stage its first release, wait for approval, or publish it. */
export function decide(version, versions) {
  if (versions === null) return 'stage';
  if (versions.includes(version)) return 'skip';
  if (versions.every(item => item === STAGE_PLACEHOLDER)) return 'waiting';
  return 'publish';
}

export function trustCommand(names) {
  return names
    .map(name => `npm trust github ${name} --file ${WORKFLOW} --repo ${REPOSITORY} --allow-publish --allow-stage-publish --yes`)
    .join('\n');
}

export function main(argv = process.argv.slice(2), root = process.cwd(), run = execFileSync, env = process.env) {
  const execute = argv.includes('--execute');
  const packages = PACKAGES.map(dir => readPackage(root, dir));
  const version = releaseVersion(packages);
  const plan = packages.map(item => ({ ...item, action: decide(version, npmVersions(item.name, run)) }));

  if (execute && plan.some(item => item.action === 'stage') && !env[STAGE_TOKEN]) {
    const names = plan.filter(item => item.action === 'stage').map(item => item.name).join(', ');
    throw new Error(`${names} not on npm yet. A first release is staged with the stage-only token in the ${STAGE_TOKEN} secret, which is not set.`);
  }

  const shell = (command, args, dir, extraEnv = {}) =>
    run(command, args, { cwd: join(root, dir), stdio: 'inherit', env: { ...env, ...extraEnv } });
  let released = false;
  for (const item of plan) {
    const label = `${item.name}@${version}`;
    if (item.action === 'skip') {
      summarize(`${label} is already on npm; skipped.`);
      continue;
    }
    if (item.action === 'waiting') {
      summarize(`${item.name} has a staged first release waiting for approval on npmjs.com (Staged Packages); skipped.`);
      continue;
    }
    shell('npm', ['ci'], item.dir);
    // The published package points at the compiled files, not the TypeScript sources.
    shell('npm', ['pkg', 'set', 'main=dist/index.js', 'types=dist/index.d.ts'], item.dir);
    shell('npm', ['run', 'build'], item.dir);
    shell('npm', ['pack', '--dry-run'], item.dir);
    if (!execute) {
      summarize(`Built and checked ${label}; dry run, nothing was published (it would ${item.action === 'stage' ? 'stage its first release' : 'publish'}).`);
      continue;
    }
    if (item.action === 'stage') {
      shell('npm', ['stage', 'publish', '--access', 'public'], item.dir, { NODE_AUTH_TOKEN: env[STAGE_TOKEN] });
      summarize(`Staged ${label} as its first release. Approve it on npmjs.com under Staged Packages (asks for 2FA).`);
    } else {
      try {
        shell('npm', ['publish', '--access', 'public'], item.dir);
      } catch (error) {
        // npm never takes a version twice; another run may have published it moments ago.
        if ((npmVersions(item.name, run) ?? []).includes(version)) {
          summarize(`${label} was published by another run meanwhile; skipped.`);
          continue;
        }
        summarize(
          `npm refused ${label}. If the package has no trusted publisher for this workflow yet, add one (asks for 2FA) and run again:\n\n\`\`\`sh\n${trustCommand([item.name])}\n\`\`\``,
        );
        throw error;
      }
      summarize(`Published ${label}.`);
    }
    released = true;
  }
  writeOutput('version', version);
  writeOutput('released', String(released && execute));
  return { version, plan, released: released && execute };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    main();
  } catch (error) {
    console.error(`Publishing failed: ${error.message}`);
    process.exit(1);
  }
}
