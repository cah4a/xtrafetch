# XtraFetch Architecture

## Overview

XtraFetch is a composable, type-safe HTTP client built on a middleware architecture with conditional application and automatic method generation.

## Core Concepts

### 1. Middleware System

Middleware functions can modify requests and responses. They follow a simple signature:

```typescript
type MiddlewareFunction = (
   context: FetchContext,
   next: () => Promise<FetchContext>,
) => Promise<FetchContext>;
```

**Key Features:**

- Middleware can be unconditional (always applies)
- Middleware can be conditional (applies based on matchers)
- Middleware composes in order

### 2. Matchers

A matcher reads the request at its current point in the chain and returns a boolean.
Use `method()`, `prefix()`, `server()` or a custom predicate.
See [conditional middleware](docs/middleware.md#conditional-middleware) for matching rules and examples.

### 3. Method Generators

A generator contributes typed methods to `client` through the middleware hook
`__createClient`. The hook receives the fetch function for the chain at registration time.

Both generators take method functions first and optional settings second.
Each function defines the client arguments and can return a `schema` to validate the result.

- [`restApi(methods, { path })`](docs/rest-api.md) prefixes each method's path.
- [`jsonRpc(methods, { path })`](docs/json-rpc.md) sends lazy calls and batches to one endpoint.

## Type System Architecture

### Type Inference Flow

```
xtraFetch()
  ↓
XtraFetch<XtraResponse, object>
  ↓
.with(middleware)
  ↓
XtraFetch<XtraResponse, object>
  ↓
.with(jsonRpc({ add: ... }, { path: "/rpc" }))
  ↓
XtraFetch<XtraResponse, { add: (a: number, b: number) => JsonRpcCall<number> }>
  ↓
.with(restApi({ getUser: ... }, { path: "/api" }))
  ↓
XtraFetch<XtraResponse, {
  add: (a: number, b: number) => JsonRpcCall<number>,
  getUser: () => Promise<XtraResponse<User>>
}>
```

### Key Type Utilities

- `XtraFetch<TOut, Client>` tracks the fetch response and the methods on `client`.
- `XtraFetchMiddleWare<TIn, TOut, TClient>` describes how middleware changes the response and which methods it adds.

## File Structure

```
src/
├── types.ts          # Core type definitions
├── client.ts         # Main XtraFetch implementation
├── matchers.ts       # Matcher functions
├── middleware.ts     # Common middleware
├── httpSignature.ts  # RFC 9421 request signing
├── generator.ts      # Client method registration
├── jsonRpc.ts        # JSON-RPC method generator
├── jsonRpc/          # Lazy calls, batching and response handling
├── restApi.ts        # REST method generator
├── retry.ts          # Retry middleware and delay functions
├── index.ts          # Public API exports
└── tests/            # Runtime and type tests
```

## Design Decisions

### 1. Conditional middleware

```typescript
xtraFetch().with(when(prefix("/reports/"), retry()));
```

`when()` returns ordinary middleware. It uses the same group execution as `baseUrl()`,
so it can also run inside an endpoint or saga branch. Both paths preserve the response type.

### 2. Method registration

```typescript
xtraFetch()
   .with(
      roundRobin(),
      baseUrl("https://a.example"),
      baseUrl("https://b.example"),
   )
   .with(restApi(restMethods, { path: "/api" }))
   .with(jsonRpc(rpcMethods, { path: "/rpc" }));
```

Register each generator in its own `.with()` call after the middleware it uses.
The client merges the new methods with existing ones. Later middleware does not
change the fetch function of an existing method. Each JSON-RPC registration
has its own ID sequence and batch queue.

### 3. Immutable Client Chain

Each `.with()` call returns a new client instance:

```typescript
const api1 = xtraFetch().with(middleware1);
const api2 = api1.with(middleware2);
// api1 !== api2
```

**Rationale:**

- Predictable behavior
- Easy to create variants
- No shared state issues

## Implementation Status

### ✅ Completed

- Core type system
- Type definitions for all components
- Conditional middleware and request matchers
- Middleware functions (signatures)
- REST and JSON-RPC method generation
- Explicit and automatic JSON-RPC batching
- Client structure and type inference

### 🚧 To Implement

- Middleware execution logic
- Retry/backoff implementation
- Request/response transformation

## Next Steps

1. Implement middleware execution engine
2. Add runtime tests
3. Add common middleware implementations
4. Documentation and examples
