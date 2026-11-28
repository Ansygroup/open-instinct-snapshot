# Skill taxonomy

Each shipped skill has one primary category in [`taxonomy.json`](./taxonomy.json). The category is maintainer metadata; it does not change a skill's trigger, access, or runtime behavior. Cross-cutting safety expectations live in the quality checklist rather than being overloaded into categories.

| Category | Purpose | Skills |
|---|---|---|
| `communication` | Read, summarize, draft, or deliver information with audience and consent boundaries. | `daily-brief`, `email-triage` |
| `coordination` | Plan time, places, and logistics while preserving approval gates. | `dining`, `rides`, `scheduling`, `travel` |
| `commerce` | Compare or acquire goods/services without bypassing consent or payment controls. | `purchases` |
| `operations` | Work with files, devices, software, or hosting systems within local and publishing limits. | `files`, `maritime`, `maritime-computer`, `web-apps` |
| `research-and-discovery` | Find, evaluate, and summarize public or owner-authorized information. | `nandaindex`, `research` |
| `trust-and-setup` | Establish identity, permissions, and safe behavior during onboarding or non-owner interactions. | `onboarding`, `trusted-network` |

Run `pnpm run check:skills` after adding, renaming, or reclassifying a skill. The taxonomy gate checks one-to-one coverage between this map and the top-level skill directories; it does not infer the correct category or replace human review.
