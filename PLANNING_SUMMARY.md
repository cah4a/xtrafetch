# XtraFetch Planning Summary

## What We've Built

We've designed a complete **type-first** HTTP client library with these key features:

### 1. **Conditional Middleware System**

Instead of applying middleware globally, you can scope it to specific requests:

```typescript
const api = xtraFetch()
  // Apply limiter only to api1.example.com
  .with(server("https://api1.example.com"), limiter({ rps: 10 }))
  
  // Apply headers only to /admin paths
  .with(prefix("/admin"), headers({ "X-Admin": "true" }))
  
  // Apply to POST/PUT/PATCH methods
  .with(method("POST", "PUT", "PATCH"), logger());
```

### 2. **Type-Safe Method Generation**

Automatically generate typed API methods from schemas:

```typescript
const api = xtraFetch()
  .with(
    jsonrpc({
      methods: {
        add: {
          arguments: z.tuple([z.number(), z.number()]),
          output: z.number()
        }
      }
    })
  );

// Fully typed - TypeScript knows this returns Promise<number>
const result = await api.add(5, 10);
```

### 3. **Composable Architecture**

Mix and match different APIs on the same client:

```typescript
const api = xtraFetch()
  .with(server("https://jsonrpc.com"), limiter({ rpm: 500 }))
  .with(jsonrpc({ methods: { ... } }))
  
  .with(server("https://rest.com"), limiter({ rpm: 1000 }))
  .with(restApi({ methods: { ... } }));

// Both APIs available!
await api.jsonRpcMethod();
await api.restMethod();
```

## File Structure

```
src/
├── types.ts           - Core type system (COMPLETE)
├── client.ts          - Main implementation (COMPLETE - types only)
├── matchers.ts        - Conditional matchers (COMPLETE - types only)
├── middleware.ts      - Common middleware (COMPLETE - types only)
├── generators.ts      - Method generators (COMPLETE - types only)
├── index.ts           - Public exports (COMPLETE)
├── example.ts         - Usage examples (COMPLETE)
└── types.test.ts      - Type tests (COMPLETE)

docs/
├── ARCHITECTURE.md    - Architecture documentation (COMPLETE)
└── QUICK_START.md     - Quick start guide (COMPLETE)
```

## Key Design Decisions

### ✅ Conditional Middleware via Tuple Syntax

```typescript
.with(matcher, middleware1, middleware2, ...)
```

**Why:** Clean, readable, groups related middleware together.

### ✅ Method Generators as First Argument

```typescript
.with(jsonrpc({ methods: {...} }), additionalMiddleware)
```

**Why:** Generator is the primary thing being added, middleware is optional scoping.

### ✅ Immutable Client Chain

Each `.with()` returns a new client instance.

**Why:** Predictable, no shared state, easy to create variants.

### ✅ Proxy-Based Method Merging

Generated methods appear directly on the client: `api.myMethod()` not `api.methods.myMethod()`.

**Why:** Clean API, type-safe, natural to use.

## What's Next (Implementation Phase)

### Phase 1: Core Runtime
- [ ] Implement middleware execution engine
- [ ] Implement context creation and transformation
- [ ] Add error handling

### Phase 2: Generators
- [ ] Implement JSON-RPC method generation
- [ ] Implement REST API method generation
- [ ] Add request/response validation with Zod

### Phase 3: Middleware
- [ ] Implement rate limiting
- [ ] Implement retry/backoff
- [ ] Implement headers/auth middleware
- [ ] Implement timeout

### Phase 4: Testing
- [ ] Runtime tests for middleware execution
- [ ] Tests for method generators
- [ ] Integration tests
- [ ] Type tests (already have structure)

### Phase 5: Polish
- [ ] Documentation
- [ ] Examples
- [ ] Performance optimization
- [ ] Error messages

## Current Status

✅ **Type system is 100% complete**
- All types are defined
- Type inference works correctly
- Method generators have proper signatures
- Conditional middleware is typed

🚧 **Runtime implementation is stubbed**
- Function signatures exist
- Implementation logic needed
- Tests needed

## How to Proceed

1. **Start with middleware execution** - This is the core runtime
2. **Then implement one generator** (JSON-RPC is simpler)
3. **Add tests as you go** - TDD approach
4. **Implement middleware one by one** - Start with simple ones (headers, baseUrl)
5. **Add complex middleware last** (rate limiting, retry)

The type system is solid and won't need changes. Focus on runtime implementation!

