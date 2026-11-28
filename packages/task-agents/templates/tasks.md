# Task List — Modified for open-instinct

Create one todo and parent-only task agent per bounded item. Each task lists its paths, dependencies, proof, and report recipient.

- [ ] [T-01] [Description] — paths: [scope file]; depends on: none; evidence: [fake test output]; report to: main.
- [ ] [T-02] [Description] — paths: [scope file]; depends on: T-01; evidence: [artifact reference]; report to: main.

## Completion gate
- Every child has reported or been cancelled.
- The owner reviews evidence and unresolved items before completion.
- A failed check blocks later dependent tasks.
