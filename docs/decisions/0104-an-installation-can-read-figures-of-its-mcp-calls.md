# ADR-0104: An Installation Can Read Figures of Its MCP Calls

## Status

Accepted (#3695) and implemented by it. That the app may count these calls, and that it is off by default and sends
nothing, are the owner's decisions (2026-12-25), recorded in the issue. How it is built was chosen in it without the
owner.

## Context

Whoever runs an installation cannot see how its MCP endpoint does: whether a tool fails, whether one has become slow,
whether a connected app is turned away. A monitoring system answers that from a page in Prometheus' format, which the
worker has for its queues (ADR-0097 decision 10) and the process that serves the app did not.

## Decisions

### 1. A port of its own, and none by default

`STAMPORAMA_METRICS_PORT` makes the process that serves the app answer `/metrics` there. Whoever can reach the app
must not be able to read it, so the app's own address has no such page. Without the setting nothing listens and
nothing is counted. A port that cannot be had is a line in the log and not a reason to stop.

### 2. The names say MCP and not Stamporama

`mcp_tool_calls_total` (`tool`, `outcome`, `reason`), `mcp_tool_call_duration_seconds` (`tool`) and
`mcp_requests_refused_total` (`reason`). Nothing about them is this app's own, so one set of panels fits any MCP
server that counts the same way, and the monitoring system's labels say which one it is.

### 3. A call is counted once, around the SDK's handling of it

The SDK refuses some wrong input before any code of ours runs, so a count inside each tool would miss it. The count
hangs on the middleware the SDK offers for `tools/call`, which it calls experimental; the SDK is pinned, and a test
goes through every way a call can end in both eras.

`ok` is a tool that did what was asked, an empty list among it. `refused` is our code saying no, with the code of the
error as its reason, and `failed` is everything else. A call whose client has gone before the answer is not counted.
A request refused before any tool is counted apart, by why. Listing the tools and connecting are not counted.

### 4. Every label comes from a list in the code

A name of a tool comes from the registry, never from the request: what a caller sent is somebody's text, and each new
one would be a new series. A tool that does not exist and one that this caller is not offered are both `other`. There
is no account, collection, credential, parameter or text of an error.

### 5. The counters start at 0

`ok` and `failed` of every tool and every reason of a refused request stand on the page from the start, because
Prometheus sees growth only from the second reading on: the first failure of a tool would go unseen. `refused` and the
times come with the first call.

## Consequences

- Each process counts its own calls since it started, so several of them are added up by whoever reads them.
- The figures name nobody, but they are not anonymous: where few people use an installation, a count and its time can
  point to one of them. Whoever runs one for others and reads them should say so.
- A few hundred series for each process, most of them 0.
- `too-large` is always 0: this endpoint has no limit of its own to the size of a request.
