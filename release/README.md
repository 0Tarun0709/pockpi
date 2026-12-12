# Release guide

PockPi is published to npm and discovered by the
[Pi gallery](https://pi.dev/packages/pockpi) via the `pi-package`
keyword. No separate Pi publish step is needed.

## 1. Prepare

- Bump the version with `npm version patch --no-git-tag-version` (or `minor` / `major`).
- Move changes from **Unreleased** into a dated `CHANGELOG.md` section and update its links.
- Run `npm ci`, `npm run typecheck`, `npm test`, and `npm pack --dry-run`.
- Optionally run `pi -e .` to test locally; stop other PockPi instances first.
- Commit and push the changes.

## 2. Release and approve

1. Create a published, non-prerelease GitHub release for the commit. Its tag
   must match the package version, e.g. `v0.1.5` for `0.1.5`.
2. [GitHub Actions](https://github.com/0Tarun0709/pockpi/actions/workflows/publish.yml)
   runs the checks and stages the npm package. A tag push alone won't trigger it.
3. Once npm's automated review finishes, run this from the repository root:

   ```sh
   npm run release:approve
   ```

   The script signs you in if needed, lists staged PockPi releases, and prompts
   you to select and review one. Confirm to approve it with npm's 2FA prompt.
   The script then verifies the approved version on npm. If you already have
   the stage ID, run `npm run release:approve -- <stage-id>` to skip the list.

   Don't rerun the workflow while the package is staged. Never share tokens,
   2FA codes, or authentication links. The GitHub release is public before npm approval.
4. Check the [Pi gallery](https://pi.dev/packages/pockpi).
   Website updates may take time.

For npm trusted publishing, use owner `0Tarun0709`, repository `pockpi`,
and workflow `publish.yml`. Direct publishing permission isn't needed. A newly
configured trusted publisher must complete its first successful publish within
two days.
