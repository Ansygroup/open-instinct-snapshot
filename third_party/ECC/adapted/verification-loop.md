# Verification loop — Modified for open-instinct

A local checklist adapted from ECC's verification-loop skill. This is a plan, not a command runner. Run only package-scoped checks authorized by the task, record measured counts, and stop at the first failed prerequisite.

1. Build the changed package.
2. Type-check the changed package.
3. Run its lint check.
4. Run its fake-only tests and record passed/failed counts.
5. Review the owner-approved diff and local security boundaries.
6. State target acceptance separately; local checks do not prove a remote or production deployment.

No command is invoked automatically, and no outside service, account, provider, credential, or telemetry is used.
