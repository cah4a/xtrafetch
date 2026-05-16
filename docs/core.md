# Core — Design

The xtrafetch core defines the runtime shape: a fetch client, a chain of middlewares, and a typed client object that middlewares can contribute methods to. This document specifies behavior — not implementation.

## Scope

- A single entry point — `xtraFetch()` — that produces a default client wrapping the platform `fetch`.
- A `.with(...)` mechanism for stacking middlewares, each potentially transforming the response type and contributing methods to the client object.
- A normalized response shape — `XtraResponse<T, E>` — used by every layer in the library.
- A context object passed to middleware, carrying mutable request fields, an event emitter, and a `next()` continuation.
- An optional response parser mechanism that middlewares can register without owning the network call.

## The client

```ts
const { fetch, client } = xtraFetch();
```

`xtraFetch()` returns a `XtraFetch<XtraResponse, {}>`. Two surfaces:

- `fetch(url, init?)` — low-level entry. Issues a request and resolves with `XtraResponse`.
- `client` — initially `{}`; middlewares may attach methods to it.

`xtraFetch()` may be called with a custom fetch function (`xtraFetch(myFetch)`); when omitted, `globalThis.fetch` is used. The custom fetch must match the standard `fetch` signature.

## Response shape

```ts
type XtraResponse<T, E = XtraResponseError> =
  | { error: null; body: T }
  | { error: E; body: null };
```

Discriminated by `error`. Library callsites uniformly check `if (result.error) ...` and use `result.body` on the success branch. Errors are never thrown across the public API for predictable failures (network errors, HTTP non-2xx, validation failures, JSON-RPC errors); they appear in the `error` field.

`XtraResponseError` is an extensible union: `Error | { status: number; body: unknown } | ValidationError | JsonRpcError`. New middlewares may extend it via additional union members.

## Response classification at the base

When the base fetch executor receives a `Response`:

- **HTTP `!ok` (status outside 2xx)** → `{ error: { status, body }, body: null }`, where `body` is parsed (see below) from the response.
- **HTTP ok** → response body is parsed and returned in `body`.
- **Thrown exception during fetch** (network failure, abort) → `{ error: <Error>, body: null }`.

### Default body parsing

- `content-type` includes `application/json` → parsed as JSON.
- Otherwise → parsed as text.

### Custom parsers

A middleware can register a `ResponseParser` by passing it to `ctx.next(parser)`. Parsers are tried in **reverse registration order** (last registered = highest priority); the first one to return `{ handled: true, value }` wins. If none handle it, the default parsing applies.

A parser receives the raw `Response` and decides whether it can handle it (typically by inspecting `content-type`).

## Middleware

```ts
type XtraFetchMiddleWare<TIn, TOut = TIn, TClient = object> =
  ((ctx: XtraFetchContext<TIn>) => MaybePromise<TOut>) & {
    __createClient?: (baseFetch) => TClient;
  };
```

Each middleware is a function that receives a context and returns the response. Middlewares may:

- **Mutate context fields** (`url`, `method`, `headers`, `body`) before calling `ctx.next()`.
- **Replace `ctx.emit`** to intercept events from downstream middlewares.
- **Call `ctx.next(parser?)`** to invoke the rest of the chain, optionally adding a parser.
- **Inspect / transform the result** of `ctx.next()` before returning.
- **Skip `ctx.next()`** entirely (e.g. short-circuit with a cached response).
- **Change the result type** — e.g. `XtraResponse<unknown>` → `XtraResponse<MyType>` — and the type system flows the change through the rest of the chain.
- **Contribute client methods** via `__createClient`, which receives the bound fetch function for that point in the chain and returns an object merged into `client`.

### Context object

```ts
type XtraFetchContext<T> = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: BodyInit;
  emit: <K extends keyof XtraFetchEvents>(event: K, data: XtraFetchEvents[K]) => void;
  next: (parser?: ResponseParser) => Promise<T>;
};
```

The context is shared by reference through the chain via getters/setters: a mutation by a middleware is visible to middlewares both above (after `next()` returns) and below. There is one logical context per request invocation.

### `.with()` composition

```ts
fetch.with(middlewareA, ...applyAfter);
```

- `middlewareA` becomes the outermost wrapper of the chain (it sees the request first, the response last). Its output type becomes the new chain's response type.
- `applyAfter` (variadic) are applied sequentially after `middlewareA`, each receiving the result type of the previous step. They do not change the response type relative to `middlewareA`.
- Client methods from each middleware's `__createClient` are merged into the cumulative `client` object.

`.with()` returns a new `XtraFetch` instance; the original is not mutated.

## Events

Middlewares communicate observable lifecycle facts via `ctx.emit(eventName, data)`. The `XtraFetchEvents` interface is extended by each middleware via TypeScript declaration merging, so the emitter is strongly typed.

Event flow:

- When a middleware replaces `ctx.emit`, it observes events emitted by downstream middlewares before optionally proxying them upward.
- Events are best-effort and one-way; emit is fire-and-forget.
- Events do not cross request boundaries except by user code (e.g. an event listener middleware that aggregates).

No event is required for correctness — they are observation hooks. Middlewares that need to influence behavior do so via context mutation or by wrapping `ctx.next()`.

## Headers handling

When a request is initiated, `headers` is normalized to a plain `Record<string, string>`. Common shapes (`Headers`, `[k, v][]`, plain object) are accepted as input. A default `accept: "application/json,text/plain"` is set unless the caller overrides it.

## Composition guarantees

- A single request flows through middlewares **in registration order on the way down**, and **in reverse on the way back up** (standard onion model).
- Each middleware sees one `next()` call by default; calling `next()` multiple times re-runs the downstream chain (legitimate use: retries).
- Mutations to context fields persist for the rest of the request and across retry loops within the same context.

## Out of scope (current)

- **Cancellation / `AbortSignal`** is not currently part of the public middleware contract. Native fetch cancellation can be threaded through `RequestInit`, but no middleware-level hook exists.
- **Streaming responses.** The current parsers are all "consume the body fully"; streaming is not modeled.
- **Per-request configuration overrides** of middleware options (e.g. "skip retries for this call"). Configuration is fixed at `.with()` time.
