# OPSM-AIO.3 — AI gateway and provider adapters

**Status:** Offline gateway and staged OpenAI Responses adapter only. No paid API call, no API key read, no live provider enabled, no storage or database migration, no UI/API route. This milestone is not a deployment authorization.

## Components

- gateway/contracts.ts: normalized model request/envelope/result validation, bounded UTF-8 text, canonical timestamps, correlation, usage and safe error categories. Structured offline fixtures use bounded JSON object validation, not a domain schema or tool-call execution.
- gateway/gateway.ts: single-attempt dispatch, AIO.2 re-routing, request/workspace/model and token-bound checks, injected adapter registry, deadline/cancellation race and normalized outcome. No automatic retry or fallback.
- providers/fake.ts: deterministic synthetic response, estimated fixture-only token counts, no network.
- providers/openai/adapter.ts: Responses API text-body mapping, injected synthetic transport, response normalization, safe error classification, and an unconditional live-mode deny.
- providers/openai/sdkTransport.ts: staged type-checked bridge to an explicitly supplied OpenAI SDK client. No client is constructed and no credentials are read. Live mode is hard-disabled in both gateway and adapter, even if registry configuration says available.
- tests/ai/orchestration/gateway-adapters.test.ts: synthetic provider responses and errors, no real credential, model, endpoint or customer data.

## Request and execution boundary

Inputs to the gateway (registry, adapter registry, request classification, policy and workspace identity) are trusted server-owned inputs, not browser-authenticated assertions. No production callers are wired. The injected offline_fixture label is not a sandbox: only reviewed developer-owned in-memory fixture transports may be supplied. Arbitrary code injected by a caller could perform its own I/O; no untrusted adapters may be registered. The gateway parses the request, independently re-evaluates AIO.2 routing, and refuses mismatched request ID, workspace ID, model identity, or requested output-token ceiling. Unsupported non-text capabilities are rejected. Structured mode requires the structured_output routing capability; the OpenAI adapter is text-only until a real schema contract exists.

The gateway bounds both request and response to 64,000 UTF-8 bytes; a conservative fixture-only preflight requires input byte length <= the trusted input-token upper estimate. This is not actual model token counting, is intentionally restrictive, and cannot serve as the sole live usage or price safety control. The attempt deadline is explicit UTC and at most 120 seconds from dispatch. Expired/cancelled requests do not dispatch. During dispatch, AbortSignal and a deadline race bound the asynchronous wait; timers cannot preempt synchronous blocking code. A cancelled/late/throwing/untrusted result is never accepted as success. Provider network cancellation may not prove remote work stopped.

Outcomes distinguish not_dispatched, confirmed_no_inflight, and ambiguous. Ambiguous outcomes require future reconciliation; never blindly retry. Reported/estimated/unknown token usage are kept distinct; validated usage is retained when response content or token limits fail. No actual cost is posted and no durable reservation exists. Provider-supplied error text and retry flags are not exposed. Even an apparently transient response is not an instruction to dispatch a fallback until trusted settlement/authorization is available. No run persistence or actual attempt-ID deduplication exists yet.

## OpenAI adapter boundary

The staged SDK call targets Responses API create with explicit model, input, max_output_tokens, store:false, stream:false, background:false; request options include signal, timeout and maxRetries:0. This does not guarantee zero provider retention if eventually enabled. No tools, previous response ID, conversation, arbitrary endpoint or credentials are accepted. Only completed assistant text output is accepted; incomplete, refusal, unexpected tool content or missing text is rejected without exposing raw upstream diagnostics. Reported usage includes input/output counts when valid; otherwise unknown. No reasoning content is returned.

API reference consulted: https://developers.openai.com/api/reference/typescript/resources/responses/methods/create
SDK configuration reference: https://github.com/openai/openai-node/blob/main/docs/configuration.md
SDK cancellation/retry behavior reference: https://github.com/openai/openai-node/blob/main/README.md
Local installed SDK compatibility is verified by targeted TypeScript compilation, not a live request.

## Remaining gates

Before any live inference: reviewed explicit feature/egress gate and synthetic canary approval, trusted authentication, payload binding and token counting, durable attempt identity/reservation, approved credentials/endpoint and provider retention review. Customer context requires AIO.4 isolation/retrieval checks. Cost/concurrency reconciliation and durable persistence remain later milestones. No production route, provider registration or activation is added here.

Verification runs AIO.1, AIO.2 and AIO.3 regression together, strict targeted typecheck including the installed SDK binding, baseline hashes, new-path collision checks, and Git status/diff/untracked-content preservation.
