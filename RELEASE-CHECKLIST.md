# Private or public release checklist

Use this only on the day the owner explicitly chooses a release target. Nothing in Round 35 publishes, pushes, deploys, or shares the project.

- [ ] **Owner decision:** record private or public target, approved version/commit, audience, and explicit go-ahead. Do not publish before that decision.
- [ ] **Licenses and provenance:** review the root license, every bundled third-party component and dependency license, required notices/attributions, and compatibility with the chosen distribution terms. Resolve unknown or conflicting terms before release.
- [ ] **Real secret scan:** scan the complete release contents and Git history with an approved real scanner; review and document every finding. As checked in the Round 35 environment, `gitleaks`, `trufflehog`, and `detect-secrets` were not installed, and no real scanner was available offline. The repository's changed-file pattern scan is a heuristic, not a substitute or a clean release scan. If still unavailable on release day, record that limitation plainly; do not describe the heuristic as a real scan.
- [ ] **Documentation:** verify install/build instructions, supported runtimes, configuration and privacy notes, links, version references, release notes, and known limitations against the exact release commit.
- [ ] **Fixtures and examples:** confirm fixtures, logs, screenshots, and demo data are synthetic and contain no personal data, real identifiers, provider credentials, or copied user content.
- [ ] **Verification:** run the serialized build, full test suite, quickstart, platform-specific checks that are available, and artifact/checksum verification on the exact release commit. List failures, skips, warnings, and the runtime used.
- [ ] **Delivery controls:** verify the intended private permissions or public destination, review the final artifact list and checksums, and preserve a recoverable local export. Do not push, deploy, publish, or make payments unless separately authorized by the owner.
- [ ] **Handoff:** record the exact commit, checks performed, scanner status, permissions, artifact hashes, and any unresolved risks. Do not imply skipped checks passed.
