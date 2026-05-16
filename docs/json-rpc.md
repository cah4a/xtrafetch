# JSON-RPC Generator — Design

A middleware that turns a JSON-RPC service definition into a typed client, in the same spirit as `restApi()`. This document specifies behavior — not implementation.

## Scope

- JSON-RPC 2.0 by default, with a knob to set the version field.
- Single endpoint per middleware instance, POST'd to a configurable path (combinable with `baseUrl()`).
- Typed call methods derived from a definition object.
- Schema validation for both inputs (params) and outputs (result), via Standard Schema.
- Explicit batching with an exported helper.
- Optional auto-batching, time- and size-windowed.
- No notifications. No XML-RPC. No per-endpoint error-data schema.

## Configuration

```ts
jsonRpc({
  version?: "2.0",              // default "2.0", written into the request envelope
  path?: "",                    // default "", combined with baseUrl()
  idGenerator?: () => string | number, // default: monotonic counter per middleware instance
  autoBatch?: {                 // default: disabled
    window: number,             // ms; 0 = next microtask only
    maxSize: number,            // flush when this many calls are queued
  },
  methods: { ... },             // the definition
})
```

All knobs except `methods` are optional.

## Method definition

Each entry in `methods` is either a **function form** or a **declarative form**.

### Function form

```ts
getUser: (id: number) => ({
  method: "user.get",
  params: [id],          // already-built params: array OR object
  schema?: UserSchema,   // optional result schema
})
```

The function receives the call arguments, returns the request body fragments. `params` is whatever the user assembled — positional `[]` or named `{}`. Validation of arguments is the caller's responsibility in this form.

### Declarative form

```ts
getUser: {
  method: "user.get",
  params: ParamsSchema,  // Standard Schema describing the params
  result?: UserSchema,
}
```

Call shape is **derived from the params schema**:

- Tuple schema (e.g. `z.tuple([z.number()])`) → method is called positionally: `client.getUser(1)`, sent as `params: [1]`.
- Object schema (e.g. `z.object({ id: z.number() })`) → method is called with a single object: `client.getUser({ id: 1 })`, sent as `params: { id: 1 }`.

Params are validated against the schema before dispatch. Validation failure surfaces as a `ValidationError` in the result; no request is sent.

## Client surface

Each definition key becomes a method on `client`. Types flow through:

- Parameters typed from the function signature (function form) or inferred from the params schema (declarative form).
- Return type is `Promise<XtraResponse<Result, JsonRpcError | ValidationError | Error>>`, where `Result` is the inferred type of the `result` (or `schema`) field, or `unknown` when absent.

Method strings on the wire are free-form (e.g. `"user.get"`); definition keys are JS identifiers.

## Request semantics

Every call is a `POST` to the configured path (joined with any `baseUrl()`), `content-type: application/json`, body:

```json
{ "jsonrpc": "2.0", "method": "<wire-name>", "params": <...>, "id": <generated> }
```

`id` comes from `idGenerator` (default: monotonic counter starting at 1, scoped to the middleware instance).

## Error model

A new variant is added to `XtraResponseError`:

```ts
type JsonRpcError = {
  type: "jsonrpc",
  code: number,
  message: string,
  data?: unknown,
}
```

Result handling rules, in order:

1. **Transport failure** (network error, non-2xx HTTP, malformed JSON envelope): `XtraResponse` with the underlying transport error.
2. **JSON-RPC error response** (`{ jsonrpc, id, error: { code, message, data? } }`): `XtraResponse` with `error` set to the `JsonRpcError` variant.
3. **Result schema validation failure**: `XtraResponse` with `error` set to `ValidationError`.
4. **Success**: `XtraResponse` with the validated/typed result in `body`.

JSON-RPC errors are not thrown; they flow through the same `XtraResponse` shape as everything else in the library.

## Batching

### Thenable returns

Calling `client.someMethod(...)` returns a thenable. The HTTP request is dispatched when the thenable is awaited or `.then()`'d. Holding the value without awaiting does not fire a request.

Consequences:

- `await client.getUser(1)` → one HTTP request, just like `restApi()`.
- `await Promise.all([client.getUser(1), client.getPost(2)])` → two separate HTTP requests, both succeed. `Promise.all` is not a batch primitive.
- The thenable is single-shot. Awaiting it twice resolves with the same result; the underlying request is not repeated.

### Explicit batch

```ts
const [user, post] = await jsonRpcBatch([
  client.getUser(1),
  client.getPost(2),
]);
```

`jsonRpcBatch` consumes the unfired thenables, dispatches a single JSON-RPC batch request, and returns a tuple of `XtraResponse`s in the same order:

```ts
Promise<{ [K in keyof T]: XtraResponse<T[K], JsonRpcError | ValidationError | Error> }>
```

Each slot is independent: errors on one call do not affect the others.

**Transport failure** (HTTP 500, network drop, malformed envelope, top-level JSON-RPC error covering the whole batch): the same error is placed in every slot of the returned tuple. Callers iterate once and need not consider a batch-level error branch.

A thenable may only participate in a single batch (or single auto-await). Passing the same call into `jsonRpcBatch` and also awaiting it directly is unspecified and should be avoided.

### Auto-batching

When `autoBatch` is configured, awaiting a call does not dispatch immediately — the call enters a per-middleware queue. The queue flushes when:

- `window` ms have elapsed since the first queued call, **or**
- `maxSize` calls are queued.

Flush dispatches the queue as a single JSON-RPC batch, through the same code path as explicit `jsonRpcBatch`. Per-call results are routed back to each awaiting thenable.

When `autoBatch` is omitted, awaiting a call dispatches immediately as a single (non-batched) JSON-RPC request. Explicit `jsonRpcBatch` always works regardless of the `autoBatch` setting.

`window: 0` means "flush on the next microtask after the first queued call" — useful for DataLoader-style coalescing of calls made in the same tick without introducing wall-clock latency.

## Composition

`jsonRpc()` is a middleware, applied via `.with()` like any other. It interacts with the rest of the chain identically to `restApi()`:

- Requests pass through all middlewares above it (e.g. `baseUrl()`, `limiter()`, `exponentialBackoff()`, headers, auth).
- A single `jsonRpc()` instance owns one endpoint URL, one id sequence, and one auto-batch queue. Multiple `jsonRpc()` middlewares can be composed onto the same client; each manages its own queue and ids.

## Out of scope (deferred)

- **Notifications** (requests with no `id`, no response). Not supported in v1; can be added without breaking the design.
- **XML-RPC.** Will be considered after JSON-RPC ships; no premature abstraction.
- **Per-endpoint typed `error.data`.** `JsonRpcError.data` stays `unknown` in v1.
- **Streaming / subscriptions.** Out of scope; JSON-RPC over WebSocket or SSE is a separate concern.
