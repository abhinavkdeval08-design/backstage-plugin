# Releases

Both packages, `@runtimeconditions/plugin-runtime-conditions` and
`@runtimeconditions/plugin-runtime-conditions-backend`, are published to npm at
the same version, the way the extensions repository publishes its bindings.

## Releasing a version

1. In a pull request, set the next version in both `package.json` and
   `backend/package.json`. They must be the same. Follow semantic versioning:
   a fix is a patch, a new feature a minor version, and a breaking change a
   major version.
2. After the merge, open **Actions → Publish to npm → Run workflow** on `main`.
   Leave **dry_run** ticked first: it builds and checks both packages and
   publishes nothing. Then run it again with **dry_run** unticked.
3. The run publishes each package whose version is not on npm yet, tags the
   commit `vX.Y.Z`, and creates a GitHub release with the backend's
   `openapi.yaml`. A version that is already on npm is skipped, so running the
   workflow again is safe.

## How each package is published

| On npm | What the run does |
| --- | --- |
| The package does not exist | Stages the first release with the `NPM_STAGE_TOKEN` secret. A maintainer approves it on npmjs.com under **Staged Packages** (asks for 2FA). |
| Only the staged placeholder (`0.0.0-stage`) | Skips it: the first release still waits for approval. |
| The version is already there | Skips it. |
| Anything else | Publishes through npm trusted publishing. No token is used. |

The logic is in `scripts/publish-npm.mjs`, tested with `node --test scripts/publish-npm.test.mjs`.

## One-time setup

1. **Stage-only token.** On npmjs.com, create a granular access token with
   **Read and write (stage only)** for the `@runtimeconditions` packages, and
   save it as the `NPM_STAGE_TOKEN` repository secret. It can only stage
   releases, never publish them, so it stays useful for any future first
   release.
2. **First release.** Run the workflow; both packages are staged. Approve both
   on npmjs.com.
3. **Trusted publisher.** Once the packages exist, add this workflow as their
   trusted publisher (asks for 2FA):

   ```sh
   for p in @runtimeconditions/plugin-runtime-conditions @runtimeconditions/plugin-runtime-conditions-backend; do
     npm trust github "$p" --file publish-npm.yml --repo runtimeconditions/backstage-plugin \
       --allow-publish --allow-stage-publish --yes
     sleep 2
   done
   ```

   npm drops a trusted publisher that is not used within 2 days, so add it
   just before the next release rather than right after the first.

Renaming `.github/workflows/publish-npm.yml` breaks the trusted publisher;
add it again with the new file name.
