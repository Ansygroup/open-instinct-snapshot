# Modified for open-instinct

This inert `oi-skill-v1` package is adapted from `agent-toolkit/skills/qa-test-planner/SKILL.md` at commit `3027f20f3181758385a1bb8c022d4041dfb4de84`. The exact upstream file is preserved at `third_party/agent-toolkit/skills/qa-test-planner/SKILL.md` (SHA-256 64adcbcf148712c6a67e9f05c5cee91b81e65da2f6ee458775c593fb0f5b657c); the upstream license is preserved at `third_party/agent-toolkit/LICENSE`.

This adaptation converts a small part of the upstream workflow into a bounded fixture-backed report shape. It contains synthetic example rows only. It has no executable scripts, network dispatch, credentials, real users, or live integrations. Loading requires the declared `fixture.read` policy; unsigned use is restricted to fixture mode and can be disabled by owner policy.
