# OPSM-AIO.12B — Controlled Ollama local provider qualification

AIO.12A is operator-reported passed. The supplied 12A transcript independently confirms all 418 unit tests and 41 evaluation cases but ends before the actual Groq receipt; retain the complete transcript separately. The exact 12A file hashes are derived from the approved installer, checked against the local repository before this stage. This qualification does not certify the missing Groq receipt.

## Procedure and scope

The selected installed model must be exactly qwen2.5-coder:7b (default) or gpt-oss:20b. No cloud tag, arbitrary model, pull, install, or external API key. The launcher starts its own Ollama executable as an isolated child bound to 127.0.0.1:11435 with OLLAMA_NO_CLOUD=1 and OLLAMA_KEEP_ALIVE=0. It requires the actual startup log to confirm cloud disabled before any inference and validates a local version response. The normal Ollama server and its config are not changed. The process uses the installed model store (existing local OLLAMA_MODELS override if present); the daemon may create ordinary runtime files, use local compute resources and update its own caches. No model download is invoked.

The runner checks exact local inventory identity, GGUF format, local size and reported model digest before the request and rechecks the digest afterwards. It builds a process-local provider registry and routing policy, confirms ordinary application gateway live dispatch remains denied, and uses one independent operator-approved synthetic diagnostic. The prompt is the unchanged Groq fictional shop arithmetic fixture, expected answer 4. The request is a nonstreaming fixed loopback POST with no tools, no redirects, no arbitrary content, no fallback or retry. Bounds: 1024 reported input tokens; 512 output tokens, 2048 context, 120-second generation deadline; GPT-OSS uses low thinking effort. Keep-alive zero requests unloading after completion. Model-reported token counts must be positive and within bounds. No provider token charges for local inference; hardware, electricity and operating costs are not represented by that value.

The launcher ensures the owned daemon and child verifier are closed and port 11435 released. Failure stops with diagnostics, does not reroute to Groq, and does not kill unrelated Ollama processes. No private business data, database connections, persistent AI writes, credentials, Git operations, dependency changes, or live application flags. The cloud-disabled claim is based on the launched environment and server startup confirmation, not an independent network packet audit. Provider-reported model digest is provenance metadata, not a cryptographic verification of all weight files.

## Verification and acceptance

303 source pins; 86 migrations; 433 unit tests (15 new); 41 offline evaluation cases. Local test results must show exactly one successful generation, two inventory requests, same digest, blocked ordinary live gateway, validated reported usage and exact answer, plus verified owned-process cleanup. No arbitrary response text, reasoning, raw server logs or model inventory are printed. Local Windows daemon behavior is not verified until the operator runs the installer and uploads the complete transcript.

Reference documentation:
- https://docs.ollama.com/faq
- https://docs.ollama.com/api/tags
- https://docs.ollama.com/api/chat
- https://ollama.com/library/qwen2.5-coder:7b
- https://ollama.com/library/gpt-oss
