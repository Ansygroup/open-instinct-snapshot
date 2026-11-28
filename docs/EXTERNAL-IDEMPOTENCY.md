# External effect idempotency contract (v1)

An effect key identifies one logical operation, not one attempt. The sender retains its original key and JSON body on every retry, including after a timeout, lost reply, or restart. A destination must atomically commit the effect and a durable receipt identifying the key and payload digest. A client cannot manufacture exactly-once behavior for a destination that lacks this transaction.

| Request or result | Contract |
| --- | --- |
| Request | `POST /effects`, `Idempotency-Key` header, bounded JSON body. Keys are 1–160 ASCII letters, digits, dots, underscores, colons or hyphens. |
| New key | Commit effect and receipt together; respond `201` with `{key, digest, replayed:false}`. |
| Existing key, same normalized body | Return the original key/digest with `200` and `replayed:true`; do not repeat the effect. |
| Existing key, changed body | `409`, no changes and no retry. |
| Timeout, disconnect, or transient response | Retry the same bytes/key within budget and with jitter; a response is not proof the first attempt did not commit. |

Digest is SHA-256 of the canonical JSON produced by the reference: object keys are ordered deterministically, arrays keep order, and primitives retain their JSON meaning. Avoid dropping receipt keys until every supported retry/recovery window has expired. If you cannot reconcile an ambiguous result, stop and show it to the owner. Cross-tenant receivers need authenticated key namespaces.

The `outcome-ledger` reference receiver writes one journal record whose payload **is** the effect and whose key and digest are the receipt. Its only HTTP adapter binds to `127.0.0.1`, rejects browser-origin requests, and requires an explicit matching bearer on the receiver and client. The bearer is checked before reading the body. This is a local single-owner reference, not production authentication or tenant isolation. The client verifies receipt key and digest and refuses non-loopback endpoints. The fixtures simulate both a retryable failure and a lost response after commit. No external destination was tested.

Prior-art idea only: [Temporal](https://github.com/temporalio/temporal) (MIT), replay-aware workflow activities and bounded retry. No external code or dependency was adopted.
