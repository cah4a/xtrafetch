# Core — Design

The xtrafetch core defines the runtime shape: a fetch client, a chain of middlewares, and a typed client object that
middlewares can contribute methods to. This document specifies behavior — not implementation.

## Scope

- A single entry point — `xtraFetch()` — that produces a default client wrapping the platform `fetch`.
- A `.with(...)` mechanism for stacking middlewares, each potentially transforming the response type and contributing
  methods to the client object.
- A saga routes a request through one or more middleware branches.
- A normalized response shape — `XtraResponse<T, E>` — used by every layer in the library.
- A context object passed to middleware, carrying mutable request fields and a `next()` continuation.
- An optional response parser mechanism that middlewares can register without owning the network call.

## The client

```ts
const { fetch, client } = xtraFetch();
```

`xtraFetch()` returns a `XtraFetch<XtraResponse, {}>`. Two surfaces:

- `fetch(url, init?)` — low-level entry. Issues a request and resolves with `XtraResponse`.
- `client` — initially `{}`; middlewares may attach methods to it.

`xtraFetch()` may be called with a custom fetch function (`xtraFetch(myFetch)`); when omitted, `globalThis.fetch` is
used. The custom fetch must match the standard `fetch` signature.

## Response shape

```ts
type XtraResponse<T, E = XtraResponseError> =
   | { success: true; error: null; body: T; response?: Response }
   | { success: false; error: E; body: null; response?: Response };
```

Discriminated by `success`. Check `if (result.success) ...`, then use `result.body` on the success branch and
`result.error` on the failure branch. Errors are never thrown across the public API for predictable failures (network errors, HTTP non-2xx, validation
failures, JSON-RPC errors); they appear in the `error` field.

`response` is the HTTP `Response`. Use it to read `status`, `headers` and `url`.

- It is absent if no response arrived, or if middleware returned a result without a request.
- Its body is already read, so `response.json()` and `response.text()` fail. Use `result.body`.
- All results of a JSON-RPC batch share one `response`.

`XtraResponseError` is an extensible union:
`Error | { status: number; body: Json } | ValidationError | JsonRpcError`. New middlewares may extend it via
additional union members.

### Type of `body`

| Request                  | Type of `body` on success                       |
| ------------------------ | ----------------------------------------------- |
| `fetch(url)`             | `Json`, plus the return type of each `parser()` |
| `fetch(url, { schema })` | The schema output                               |

`Json` is the type of all values that JSON can contain. Text responses are strings, so `Json` includes them.

`schema` is a Standard Schema. xtrafetch validates the final result, after all middleware. A validation failure is not
retried and does not trigger failover. The fetch function and the middleware do not receive `schema`.

## Response classification at the base

When the base fetch executor receives a `Response`:

- **HTTP `!ok` (status outside 2xx)** → `{ success: false, error: { status, body }, body: null }`, where `body` is
  parsed (see below) from the response.
- **HTTP ok** → `{ success: true, error: null, body }`, where `body` is the parsed response body.
- **Connection failure**, before the response or during the body download → `error` is a `NetworkError`. The original
  error is in `error.cause`. `fetch` reports an invalid URL in the same way, so it also becomes a `NetworkError`.
- **Abort, invalid JSON in a 2xx response or an exception in a custom parser** → `error` is the original `Error`. A
  connection that drops while a custom parser reads the body also gives the original error.

### Default body parsing

- `content-type` includes `application/json` → parsed as JSON. An empty body gives `null`.
- Otherwise → parsed as text.
- If a response outside 2xx contains invalid JSON, `body` is its text.

### Custom parsers

A middleware can register a `ResponseParser` by passing it to `ctx.next(parser)`. Parsers are tried in **reverse
registration order** (last registered = highest priority); the first one to return `{ handled: true, value }` wins. If
none handle it, the default parsing applies. `value` must be `Json`. For other types, use
[`parser()`](middleware.md#parsercontenttype-parsefn).

A parser receives the raw `Response` and decides whether it can handle it (typically by inspecting `content-type`).

## Middleware

```ts
type XtraFetchMiddleWare<TIn, TOut = TIn> = (
   ctx: XtraFetchContext<TIn>,
) => MaybePromise<TOut>;

type ClientGenerator<Client> = {
   <T extends XtraResponse>(ctx: XtraFetchContext<T>): Promise<T>;
   __createClient: (baseFetch) => Client;
};
```

Each middleware is a function that receives a context and returns the response. Middlewares may:

- **Mutate context fields** (`url`, `method`, `headers`, `body`) before calling `ctx.next()`.
- **Call `ctx.next(parser?)`** to invoke the rest of the chain, optionally adding a parser.
- **Inspect / transform the result** of `ctx.next()` before returning.
- **Skip `ctx.next()`** entirely (e.g. short-circuit with a cached response).
- **Change the result type** — e.g. `XtraResponse<Json>` → `XtraResponse<MyType>` — and the type system flows the
  change through the rest of the chain. In `.with(a, b)`, only `a` can change the type.
- **Contribute client methods**, as a `ClientGenerator`, via `__createClient`, which receives the bound fetch function for that point in the
  chain and returns an object merged into `client`.

### Context object

```ts
type XtraFetchContext<T> = {
   url: string;
   method: string;
   headers: Record<string, string>;
   body?: BodyInit;
   readonly init?: Readonly<Omit<RequestInit, "method" | "headers" | "body">>;
   next: (parser?: ResponseParser) => Promise<T>;
};
```

Middleware in the same chain shares a request context. Changes are visible both before and after `next()` returns. Each
call to a saga branch gets a fresh context.

`ctx.init` holds the remaining fetch options, including `signal`. The client passes these options to the transport
together with the current method, headers and body.

### `.with()` composition

```ts
xtraFetch().with(middlewareA, middlewareB);
```

- Each middleware wraps the previous chain. In this example, `middlewareB` sees the request first and the response last.
- The first middleware in a call can change the response type. Additional middleware in that call must preserve it.
- Client methods use the fetch function available when their middleware was added.

`.with()` returns a new `XtraFetch` instance and leaves the original unchanged.

## Sagas

Pass the saga first, then one or more middleware functions. Each function defines a branch. Put each endpoint's
credentials inside its own `baseUrl()`.

```ts
const { fetch } = xtraFetch().with(
   roundRobin(),
   baseUrl("https://a.example", bearer(tokenA)),
   baseUrl("https://b.example", bearer(tokenB)),
);

await fetch("/items");
await fetch("/users");
```

- Each `.with(saga, ...branches)` call has independent state. Clients derived from that call share the same state.
- Branches preserve the response type. Add `restApi()` in a subsequent `.with()` so its methods use the saga.
- Absolute HTTP and HTTPS URLs skip the saga and its branch middleware. Shared middleware still runs.
- Add `retry()` inside `baseUrl()` to retry on that endpoint. Add it after the saga to select again on each
  attempt.

### Choosing a strategy

| Strategy                     | How it routes the request                                                   |
| ---------------------------- | --------------------------------------------------------------------------- |
| `roundRobin()`               | Visit each branch in order. Advance when a request starts.                  |
| `random()`                   | Give each branch the same chance on each request.                           |
| `sticky()`                   | Send each URL to the same branch while the branch list stays the same.      |
| `leastBusy()`                | Choose the branch with the fewest requests in flight. Rotate through ties.  |
| `weightedRoundRobin([2, 1])` | Spread requests in proportion to the weights. The example repeats A, B, A.  |
| `weightedRandom([2, 1])`     | Give A twice the chance of B on each draw.                                  |
| `weightedLeastBusy([2, 1])`  | Divide the in-flight count by the branch weight. Choose the lowest value.   |
| `healthiest()`               | Rotate among endpoints that have no recent retryable failure.               |
| `fastest()`                  | Sample each endpoint, then prefer the lowest average response time.         |
| `failover()`                 | Try endpoints in order, starting from the first for each request.           |
| `race()`                     | Start parallel reads. Return the first success and cancel pending requests. |

Use `sticky((url, options) => key)` to select a different key, such as a tenant ID. A key can map to a different branch
if the branch count or order changes.

Supply one finite, non-negative weight per branch in registration order. Zero disables a branch. The total must be
positive and finite.

Both least-busy strategies count a request until its branch finishes, including response parsing. If A and B are busy
and B finishes first, the next request goes to B. Failures and cancellations release the branch when the call settles.

### Health and latency

`healthiest()` and `fastest()` learn from real requests. They send no background probes. A network error, a rejected
branch, HTTP 429 or a server error puts the endpoint on cooldown. Caller cancellation does not affect the measurements.
If all endpoints are cooling down, the next request goes to the one due to recover first.

- Set `cooldownMs` on either strategy to change the 30-second cooldown.
- `fastest()` measures time through response parsing. The first sample sets the average. Each later sample contributes
  25% to the new average. After 30 seconds without a sample, the next measurement starts a new average. Set
  `sampleIntervalMs` to change this interval.

### Requests to multiple endpoints

`failover()` and `race()` can send a bodyless GET or HEAD request to several endpoints. All other requests go to the
first branch once.

- `failover()` advances on the same failures that trigger cooldown. It stops on an ordinary client error such as HTTP 404. If every attempt fails, it returns or rethrows the last failure.
- `race()` waits for a success even if another branch fails first. If all branches fail, it returns or rethrows the
  first registered branch's failure. Caller cancellation reaches every pending branch.

### Custom sagas

The client calls `createFetch` once per registration. Each branch is a fetch function that runs its own middleware and
the chain registered before the saga. A branch call does not enter the same saga again.

```ts
const probeBeforeFetch: Saga = {
   createFetch([send]) {
      return async (url, options) => {
         await send("/health", { method: "HEAD", signal: options?.signal });
         return send(url, options);
      };
   },
};

xtraFetch().with(probeBeforeFetch, baseUrl("https://a.example"));
```

The probe has its own options. Forward the original `options` to preserve the caller's request and response parsers.

## Headers handling

When a request is initiated, `headers` is normalized to a plain `Record<string, string>`. Common shapes (`Headers`,
`[k, v][]`, plain object) are accepted as input. A default `accept: "application/json,text/plain"` is set unless the
caller overrides it.

## Composition guarantees

- Each middleware sees one `next()` call by default; calling `next()` multiple times re-runs the downstream chain
  (legitimate use: retries).
- Mutations to context fields persist for the rest of the request and across retry loops within the same context.

## Out of scope (current)

- **Streaming responses.** The current parsers are all "consume the body fully"; streaming is not modeled.
- **Per-request configuration overrides** of middleware options (e.g. "skip retries for this call"). Configuration is
  fixed at `.with()` time.
