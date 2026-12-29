# OPSM-AIO.12A — Controlled Groq provider qualification

AIO.11D R1 is the accepted baseline. This is the first hosted-provider qualification, not production activation or general live gateway execution. Completion requires the operator's successful real-provider transcript.

## Provider and scope

- Provider: Groq; model: openai/gpt-oss-20b; fixed HTTPS endpoint: https://api.groq.com/openai/v1/chat/completions.
- Public synthetic fixture only: a fictional shop needs 12 panels and has 8; the expected answer is 4. No OPOSSUM business data, workspace records, tools, approvals, conversation input, documents, or identifiers are transmitted.
- The qualification creates a process-local registry and routing policy, checks exact route and cost bounds, and confirms the ordinary application gateway denies a live adapter before the separately authorized one-shot diagnostic. No generic live gateway path is enabled.
- Maximum one POST attempt per explicit run; no retry, fallback, streaming, tools, redirect or durable AI write. The deadline is 20 seconds; output request cap is 512 completion tokens; input qualification accounting bound is 1024 tokens, including overhead. Provider-reported usage must be positive, consistent and within both limits; unknown usage is a failure, not zero.
- Response size is bounded to 64,000 bytes; exact model, one terminal assistant choice, non-tool output, usage and synthetic result are validated. Reasoning, raw response bodies, provider errors and secrets are never reported. Only bounded metadata and result status are printed.
- Masked local Groq API key, passed through stdin to a child process with environment allowlist. No .env, database, API browser endpoint, dependencies, Git write or production flag change. Do not paste a key into chat. Use a separate test key and revoke it when done.

## Price and account review

Reference public model pricing reviewed 2026-12-28: USD 0.17 per million uncached input tokens and USD 0.36 per million completion tokens. With the test qualification bounds, rounded public token-price estimate is USD 0.000360 (360 micro-USD), not a provider-enforced credit or billing cap. Actual account terms, charges, availability and quotas control. Free-tier access is account-dependent; examine billing and limits before approval. Unknown failures may have incurred usage. No automatic retry. Confirm applicable data terms; only synthetic public material is permitted regardless of retention settings.

Official sources:
- https://console.groq.com/docs/model/openai/gpt-oss-20b
- https://console.groq.com/docs/api-reference
- https://console.groq.com/docs/reasoning
- https://console.groq.com/docs/rate-limits
- https://console.groq.com/docs/your-data
- https://console.groq.com/docs/billing-faqs

## Acceptance

The installer verifies exact AIO.11D R1 artifacts and all prior approved changes, performs strict targeted type checking, 418 unit tests (14 new), all 41 offline evaluation cases, then prompts for an explicitly approved masked test key. A successful transcript requires a 200 response, one attempt, ordinary gateway still blocked, report usage bounds, exact arithmetic result, and final repository hashes. Full provider behavior, model quality, durable accounting, private-data egress, tool use, multi-model/fallback routing, worker dispatch, production security/performance and deployment remain separate gates.
