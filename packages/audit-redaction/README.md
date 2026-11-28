<!-- Copyright (c) the project owner -->
# @open-instinct/audit-redaction

Bounded, in-process redaction for data retained in tool audit snapshots. It masks common credential-shaped text, values under secret-like field names, and opaque values explicitly registered by the caller. It returns a detached projection and never mutates execution arguments.

The transformer uses explicit limits for recursion depth, string size, array length, and object field count. Oversized strings are omitted before credential-pattern scanning; cycles are marked, non-plain objects are omitted, and accessor properties are not invoked. These bounds limit traversal work but are not a general-purpose sandbox for hostile JavaScript objects.

`ToolRuntime.registerSensitiveValue(value)` keeps a value only in process memory for up to one hour and returns an idempotent release function. Registration is limited to 128 values, 4,096 characters per value, and 32,768 total characters. The redactor exposes no read-back API and does not write registered values.

This is an audit-boundary safeguard, **not a secret vault or a zeroization guarantee**. It does not change arguments passed to tools or successful tool outputs. It cannot protect values in tool implementations, provider logs, application logs, model prompts, or arbitrary fields whose values neither match known credential shapes nor have been registered. Real credential handling remains outside the fixture-only scope.

Parts of the text-redaction implementation are adapted from `shared/redact.ts` and generic field-name rules from `server/redact.ts` in `https://github.com/milind-soni/OpenMausBot` (Apache-2.0, commit `95f3c9f1628ce72b8b83373af7bfa46400f1c187`). The complete `shared/redact.ts` source snapshot, LICENSE, and upstream NOTICE are retained under `third_party/secret-redaction/`; `server/redact.ts` was inspected but not copied as a complete file. See `NOTICE` and `NOTICE.third-party.txt`.
