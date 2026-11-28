<!-- Copyright (c) the project owner -->
# @open-instinct/memory-evolve

Self-improving multilingual memory store with why-trace provenance and re-verify scheduling for Open Instinct:

- **Fact lifecycle (`MemoryStore`)**: `add`, `query`, `correct`, `decay`, `merge`, `explain(factId)` why-trace provenance chains, and `markReverified()`.
- **Confidence scoring**: Source-weighted base confidence, duplicate reinforcement, access-count retention boost, and exponential half-life decay.
- **User corrections always win**: `correct()` supersedes conflicting facts, sets `confidence: 1.0`, and locks the key (`lockedByCorrection: true`) so weaker later inferences never overwrite an explicit owner correction.
- **Multilingual & RTL normalization**: Handles English and global scripts alongside full Arabic normalization (diacritics/tatweel stripping, Alef/Yaa unification, and Arabic-Indic/Eastern numeral normalization).
- **High-impact re-verification**: Automatically schedules `needsReverify: true` on aged high-impact facts (addresses, allergies/medical, bank/account IDs, spend rules) until confirmed by the owner.
- **Testable conversation learning**: `learnFromConversation()` runs behind the `MemoryExtractor` interface (`FakeMemoryExtractor` included for offline tests; zero network calls).
- **Atomic JSON persistence**: `JsonFileMemoryBackend` writes via temporary file + `fsync` + atomic rename.
- **Plain-file export and deterministic recall**: `exportPlainMemoryFile` writes all facts as a stable, human-readable Markdown snapshot with canonical embedded records, a SHA-256 corruption checksum, atomic replacement and owner-only `0600` mode. `loadPlainMemoryFile` rejects symlink/non-regular input; `recallPlainMemoryFile` performs read-only local recall and defaults its clock to the export timestamp. The unkeyed checksum detects accidental edits; it is not an authenticity signature or an owner approval.
