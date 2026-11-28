# Context.dev

`@open-instinct/context` adds one optional `context_answers` tool. It uses the
Context.dev Answers API to research current questions, read public URLs and return
a structured answer with the source pages it used.

Set `CONTEXT_DEV_API_KEY` before starting the agent:

```bash
export CONTEXT_DEV_API_KEY=ctxt_secret_...
pnpm instinct dev
```

The tool uses `fast` mode unless the agent requests `ultra` for deeper research.
It is tagged `web.read`, so the existing web permission row controls access. API
responses are marked as untrusted web data before the model sees them. The result
is limited to **32 KiB of UTF-8 output by default**, including the untrusted-data
wrapper. Hosts may set `maxOutputBytes` on `contextTools` from 512 bytes through
256 KiB. When the limit is reached, complete source URLs are retained ahead of
answer fields where they fit; omitted content is reported in the bounded JSON
envelope. Tests inject only an in-memory fake fetch and synthetic replies.

The output-shaping boundary is original Open Instinct code. It is conceptually
inspired by Headroom's separation of output shaping from input handling; no
Headroom code or dependency is reused. See `third_party/headroom/` and
`THIRD_PARTY_NOTICES.md` for the pinned Apache-2.0 reference and attribution.
