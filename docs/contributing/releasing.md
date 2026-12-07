# Releasing packages

The release workflow runs on a tag matching `v*`. It uses Node 22, runs unit tests and builds the application, core and TypeScript SDK. It copies the player bundle into its package, extracts the changelog notes for the tag, verifies all three package versions against the tag, publishes with npm provenance, and creates a GitHub release. Missing notes or a version mismatch stop the workflow before anything is published.

1. Update `CHANGELOG.md` with a nonempty `## [version]` section. The workflow extracts its release notes until the next level-two heading.
2. Run `node scripts/version.mjs 1.2.3` with the intended version. This updates `packages/core/package.json`, `packages/player/package.json` and `sdk/typescript/package.json`; it does not change the root package version.
3. Commit the changes and push a matching tag such as `v1.2.3`.
4. Configure the repository secret `NPM_TOKEN` with permission to publish all three packages. The workflow passes it as `NODE_AUTH_TOKEN`; its `id-token: write` permission supports npm provenance. The GitHub token creates the release.

The version script accepts three numeric components and an optional prerelease suffix. A mismatch or missing changelog notes fails the workflow. See [testing](/contributing/testing) before tagging.
