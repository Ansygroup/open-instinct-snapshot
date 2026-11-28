# Modified for open-instinct

This inert `oi-skill-v1` package is adapted from `agentic-security-playbooks/agentic-security-playbook.md` at commit `cbd49f8467d55c480e1ba20a101c15b57508f912`. The exact upstream file is preserved at `third_party/agentic-security-playbooks/agentic-security-playbook.md` (SHA-256 f57f1db8d972ddbe686203cf96c083c8b91a5c3dc6bade347b81203c07611253); the upstream license is preserved at `third_party/agentic-security-playbooks/LICENSE`.

This adaptation converts a small part of the upstream workflow into a bounded fixture-backed report shape. It contains synthetic example rows only. It has no executable scripts, network dispatch, credentials, real users, or live integrations. Loading requires the declared `fixture.read` policy; unsigned use is restricted to fixture mode and can be disabled by owner policy.
