# REST API Generator — Design

A middleware that turns a REST endpoint definition into a typed client. This document specifies behavior — not implementation.

## Scope

- Definition-driven typed methods on `client`.
- Optional Standard Schema validation of response bodies, with the result type inferred from the schema.
- Per-endpoint method, path, and body — fully controlled by the user.
- Pass-through behavior at the request level; the middleware itself does not transform requests or responses.

## Configuration

```ts
restApi({
  getUser: (id: number) => ({
    path: `/users/${id}`,
    method: "GET",
    body?: unknown,
    schema?: UserSchema,
  }),
  createUser: (input: NewUser) => ({
    path: "/users",
    method: "POST",
    body: input,
    schema: UserSchema,
  }),
});
```

Each definition entry is a **function** that receives call arguments and returns an endpoint config:

- `path` — request path. Joined with any `baseUrl()` upstream.
- `method` — HTTP method.
- `body` — optional. When provided, serialized as JSON and a `content-type: application/json` header is set.
- `schema` — optional Standard Schema. When present, the success body is validated, and the inferred output type is used as the method's result type.

## Client surface

Each definition key becomes a method on `client`:

- Parameters and arity flow from the user-supplied function.
- Return type is `Promise<XtraResponse<Result, XtraResponseError>>`, where `Result` is the inferred output of `schema` if present, otherwise `unknown`.

The method invokes the full upstream middleware chain via the underlying `fetch`, so all middlewares above (`baseUrl`, `bearer`, `limiter`, `exponentialBackoff`, etc.) apply.

## Result handling

Rules, in order:

1. **Underlying fetch returned an error** → returned unchanged.
2. **Schema present** → validate the response body.
   - On validation failure: `XtraResponse` with `error` set to `ValidationError`.
   - On success: `XtraResponse` with `body` set to the validated (and possibly transformed) value.
3. **No schema** → the underlying response is returned unchanged.

## Composition

The `restApi()` middleware is a pass-through at the request level — it does not modify `ctx` or short-circuit `ctx.next()`. Its sole purpose is to contribute typed client methods via `__createClient`.

A client may compose multiple `restApi()` instances (e.g. for distinct API surfaces) alongside `jsonRpc()` and any other middleware; method names across all `__createClient` contributions are flattened onto `client`. Name collisions are last-write-wins (later `.with()` calls override earlier keys).

## Out of scope

- **Query string helpers.** Users construct paths themselves (template literals, URLSearchParams, etc.).
- **Request body schema validation.** Only response bodies are validated; input is the user's responsibility.
- **Non-JSON request bodies.** When `body` is provided, it is JSON-serialized. Sending FormData, blobs, etc., requires going around `restApi()` (e.g. direct `fetch()`).
- **Per-endpoint error-shape schema.** Errors flow through the standard `XtraResponseError` union.
