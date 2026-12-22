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

Method generators create typed API methods on the client:

```typescript
interface MethodGenerator<TMethods extends Record<string, any>> {
   readonly __methods: TMethods;
   generate(baseFetch: (context: FetchContext) => Promise<Response>): TMethods;
}
```

**Built-in Generators:**

- `jsonrpc()` - Generate JSON-RPC methods
- `restApi()` - Generate REST API methods

## Type System Architecture

### Type Inference Flow

```
xtraFetch()
  ↓
XtraFetch<{}>  (no methods yet)
  ↓
.with(middleware)
  ↓
XtraFetch<{}>  (still no methods)
  ↓
.with(jsonrpc({ methods: { add: ... } }))
  ↓
XtraFetch<{ add: (a: number, b: number) => Promise<number> }>
  ↓
.with(restApi({ methods: { getUser: ... } }))
  ↓
XtraFetch<{ 
  add: (a: number, b: number) => Promise<number>,
  getUser: () => Promise<User>
}>
```

### Key Type Utilities

1. **`XtraFetch<TMethods>`** - Main client type that merges methods
2. **`MethodGenerator<TMethods>`** - Interface for method generators
3. **`ExtractMethods<T>`** - Extract method types from generator
4. **`ExtractAllMethods<T[]>`** - Merge methods from multiple generators

## File Structure

```
src/
├── types.ts          # Core type definitions
├── client.ts         # Main XtraFetch implementation
├── matchers.ts       # Matcher functions
├── middleware.ts     # Common middleware
├── generators.ts     # Method generators (jsonrpc, restApi)
├── index.ts          # Public API exports
├── example.ts        # Usage examples
└── types.test.ts     # Type tests
```

## Design Decisions

### 1. Conditional middleware

```typescript
xtraFetch().with(when(method("GET"), exponentialBackoff()));
```

`when()` returns ordinary middleware. It uses the same group execution as `baseUrl()`,
so it can also run inside an endpoint or saga branch. Both paths preserve the response type.

### 2. Method Generators as First Argument

```typescript
.with(jsonrpc({ methods: {...} }), middleware1, middleware2)
```

**Rationale:**

- Generator is the "main" thing being added
- Additional middleware can be scoped to that generator
- Type system can detect generator in first position

### 3. Proxy-based Method Merging

Methods are merged into the client using a Proxy:

```typescript
new Proxy(client, {
   get(target, prop) {
      if (prop in target.methods) return target.methods[prop];
      return Reflect.get(target, prop);
   },
});
```

**Rationale:**

- Clean API: `api.myMethod()` instead of `api.methods.myMethod()`
- Type-safe: TypeScript knows all methods
- No naming conflicts: generated methods take precedence

### 4. Immutable Client Chain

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
- Method generators (signatures)
- Client structure and type inference

### 🚧 To Implement

- Middleware execution logic
- JSON-RPC method generation
- REST API method generation
- Retry/backoff implementation
- Request/response transformation

## Next Steps

1. Implement middleware execution engine
2. Implement JSON-RPC generator
3. Implement REST API generator
4. Add runtime tests
5. Add common middleware implementations
6. Documentation and examples
