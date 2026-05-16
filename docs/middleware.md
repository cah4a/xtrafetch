# Built-in Middleware — Design

Behavior specification for the middlewares shipped in `basic.ts`. Each entry says what the middleware does and what guarantees it makes, not how it does it.

## `baseUrl(basePath, ...inner?)`

Prefixes every request URL with `basePath`, unless the URL already starts with `http`.

- A subsequent middleware sees the rewritten `ctx.url`.
- Optionally takes additional middlewares as variadic args; those run *under* `baseUrl` for the rest of the chain. This is sugar for grouping middlewares logically under a base URL.

## `headers(init)`

Merges a fixed set of headers into every request. Accepts the same shapes as `RequestInit.headers` (`Headers`, `[k,v][]`, plain object). Per-request headers take precedence over `headers()`'s additions only if set after `headers()` runs in the chain.

## `bearer(token, refresh?)`

Adds `authorization: Bearer <token>` to every request.

- `token` is a function (sync or async) returning the current token, called once per request before dispatch.
- If `refresh` is supplied **and** the downstream call returns a `{ status: 401 }` error, `refresh()` is awaited, a new token is fetched, and the request is retried **once**.
- A second 401 is returned as-is; no further retries.

## `statusCodes(...statuses)`

Whitelists HTTP statuses that would otherwise be treated as errors. If a downstream `{ error: { status, body } }` matches one of the listed statuses, it is converted into `{ error: null, body }` — the status's payload becomes the success body.

Useful for APIs that signal "expected" non-2xx outcomes (e.g. `404` for "not found" returning a meaningful payload).

## `parser(contentType, parseFn)`

Registers a custom response parser for a content type.

- Adds `contentType` to the request's `Accept` header.
- When the response's `content-type` matches, `parseFn(response)` is called and its return value becomes `body`.
- Changes the chain's response type to `XtraResponse<TOut>`, where `TOut` is the parser's return type.

Parsers are matched in reverse registration order; the most recently added parser has priority.

## `exponentialBackoff(options?)`

Retries failed requests with exponentially growing delay.

Options:

- `maxRetries` (default 3) — number of additional attempts after the first.
- `initialDelay` (default 1000ms) — base delay; doubles per attempt.
- `maxDelay` (default 30000ms) — cap on per-attempt delay.
- `shouldRetry(result)` — predicate for "retry this response?". Default: retry on network errors (`Error` without `status`), 5xx, and 429.

Behavior:

- For each attempt, calls `ctx.next()` once. If `shouldRetry(result)` is true and retries remain, waits `min(initialDelay * 2^attempt, maxDelay)` ms and retries.
- Exceptions thrown by `ctx.next()` are treated as retryable until retries exhaust, then re-thrown.
- Emits `retry:attempt` before each backoff sleep, and `retry:exhausted` when giving up.
- Idempotency is the caller's responsibility — `exponentialBackoff` does not inspect method or body.

## `limiter(options)`

Token-bucket rate limiter. Holds requests until a token is available.

Options (at least one required):

- `requestsPerSecond` — refill rate in tokens per second; bucket capacity equals this value.
- `requestsPerMinute` — equivalent rate, normalized to per-second internally.

Behavior:

- Bucket starts full.
- Tokens refill continuously at the configured rate, up to capacity.
- Each request consumes one token. If none available, the request waits in FIFO order.
- Emits `limiter:state` before and after acquiring a token (with current capacity and queue length), and `limiter:waited` if waiting took non-zero time.

## `alternatives(chains, options?)`

Routes each request to one of several middleware chains according to a strategy.

Options:

- `strategy` (default `"round-robin"`):
  - `"round-robin"` — cycle through chains.
  - `"least-loaded"` — pick the chain with the highest reported limiter capacity (favors least rate-limited backends).
  - `"least-inflight"` — pick the chain with the fewest inflight requests.
  - `"healthiest"` — pick the chain with the highest success rate (`successes / (successes + errors)`; empty stats count as 1.0).

Each chain receives a context with a wrapped `emit` so that per-chain state (limiter capacity, inflight count, success/error counts) is tracked without leaking the routing detail to user listeners. The selected chain index is reported via `alternatives:selected`.

Throws at construction time if `chains` is empty.

## `eventListener(handlers)`

Registers per-event callbacks. Each handler runs synchronously when its event is emitted somewhere downstream, before the event is proxied upward to any further listeners.

Handlers are typed against `XtraFetchEvents`; only registered events are observable. Unregistered events pass through silently.

## `stats()`

Returns a tuple `[middleware, getStats]`.

The middleware aggregates events into a `ClientStats` snapshot, covering:

- Counters: total/successful/failed requests, retries, network/server/client errors.
- Inflight gauge.
- Rolling average of request duration.
- Optional limiter section (capacity, queue length, total wait time) populated only if a `limiter()` middleware emits.

`getStats()` returns a shallow copy of the current `ClientStats`. Calls are independent of the request lifecycle.

## Event vocabulary

The following events are part of the public contract; middlewares may emit them, listeners may consume them:

- `request:start { url, method }`
- `request:success { status, duration }`
- `request:error { status?, networkError?, message }`
- `retry:attempt { attempt, maxRetries, delay }`
- `retry:exhausted { attempts }`
- `limiter:state { capacity, queueLength }`
- `limiter:waited { waitTime }`
- `alternatives:selected { index, strategy }`

Additional events may be added by new middlewares via TypeScript declaration merging on the `XtraFetchEvents` interface.

## Composition notes

- All middlewares above are independent and composable in any order, though some combinations have implied precedence: rate limiting typically goes near the bottom (closest to network); retries typically wrap rate limiting (so backoff measures from after the limiter releases); `bearer` typically sits above `baseUrl` so the token applies to every endpoint.
- `alternatives()` is the only middleware that *replaces* a portion of the downstream chain per request; everything else strictly wraps it.
