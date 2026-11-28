# Modified for open-instinct

This inert `oi-skill-v1` package is adapted from `agent-skills/skills/accessibility-engineering/SKILL.md` at commit `e997ac5b9a74eab332d5e9793bb38a38c8cfdd74`. The exact upstream file is preserved at `third_party/agent-skills/skills/accessibility-engineering/SKILL.md` (SHA-256 75890ff5b6ec110606d023905a2905294b5fd87de60ae7b5f675099ee24dcebe); the upstream license is preserved at `third_party/agent-skills/LICENSE`.

This adaptation converts a small part of the upstream workflow into a bounded fixture-backed report shape. It contains synthetic example rows only. It has no executable scripts, network dispatch, credentials, real users, or live integrations. Loading requires the declared `fixture.read` policy; unsigned use is restricted to fixture mode and can be disabled by owner policy.
