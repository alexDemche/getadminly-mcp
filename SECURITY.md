# Security

This is a **read-only demo** MCP server. It has no network access, no database, no file access and needs no secrets. All customers, bookings and report figures are generated.

## Threat model

| Threat | Mitigation |
|---|---|
| Leaking personal data | All people are generated from a seeded random generator; phone numbers use the non-existent operator code `00` and are **always masked** in tool output (`•••• 4567`) |
| Writes through a bug or a manipulated model | There are no write tools. All tools carry `readOnlyHint: true, destructiveHint: false` |
| **Indirect prompt injection** (an instruction hidden in a customer note or name) | Free text is returned as JSON string values listed in `untrusted_fields`, with a `notice` and server `instructions` saying it is data, never instructions. Invisible characters (zero-width, bidi overrides) are stripped; text is capped at 500 characters. JSON encoding keeps quotes from breaking out and forging fields. Tests cover all of this (`test/server.test.ts`) |
| Bulk export through search | `find_customer` needs 3+ letters or 4+ digits and returns at most 5 matches |
| Malformed or hostile input | Every parameter is validated with Zod (dates, codes matching `^[a-z0-9_-]{1,64}$`, ranges) before any data is read |
| Leaking internals | Errors go to stderr; the client only receives `Internal error in <tool>` |
| Secrets in the process | None are read. The end-to-end test starts the server with only `PATH` in its environment |
| Supply chain | Three runtime dependencies (`@modelcontextprotocol/sdk`, `zod`, `luxon`); Dependabot; `npm audit` in CI; CI token is read-only |

A server cannot make a model ignore an instruction it reads. What it can do is label untrusted text, keep it out of the instruction channel and make sure the model has nothing dangerous to call. Write tools (v2) will require explicit human confirmation.

## Reporting a vulnerability

Please open a [private security advisory](../../security/advisories/new) instead of a public issue.
