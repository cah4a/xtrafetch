# XtraFetch Quick Start

## Installation

```bash
pnpm add xtrafetch zod
```

## Basic Usage

```typescript
import { xtraFetch, baseUrl, headers } from 'xtrafetch';

const api = xtraFetch()
  .with(baseUrl("https://api.example.com"))
  .with(headers({ "X-API-Key": "secret" }));

const response = await api.fetch("/users");
```

## Conditional Middleware

Apply middleware only to specific requests:

```typescript
import { xtraFetch, server, prefix, limiter } from 'xtrafetch';

const api = xtraFetch()
  // Apply to specific server
  .with(
    server("https://api1.example.com"),
    limiter({ rps: 10 })
  )
  
  // Apply to specific path prefix
  .with(
    prefix("/admin"),
    headers({ "X-Admin": "true" })
  );
```

## JSON-RPC API

Generate typed JSON-RPC methods:

```typescript
import { xtraFetch, jsonrpc } from 'xtrafetch';
import { z } from 'zod';

const api = xtraFetch()
  .with(
    jsonrpc({
      methods: {
        add: {
          arguments: z.tuple([z.number(), z.number()]),
          output: z.number()
        },
        getUser: {
          arguments: z.tuple([z.string()]),
          output: z.object({
            id: z.string(),
            name: z.string()
          })
        }
      }
    })
  );

// Fully typed!
const sum = await api.add(5, 10);  // Type: number
const user = await api.getUser("123");  // Type: { id: string, name: string }
```

## REST API

Generate typed REST methods:

```typescript
import { xtraFetch, restApi } from 'xtrafetch';
import { z } from 'zod';

const api = xtraFetch()
  .with(
    restApi({
      methods: {
        getUsers: {
          path: "/users",
          method: "GET",
          output: z.array(z.object({
            id: z.string(),
            name: z.string()
          }))
        },
        createUser: {
          path: "/users",
          method: "POST",
          body: z.object({
            name: z.string(),
            email: z.string()
          }),
          output: z.object({
            id: z.string()
          })
        }
      }
    })
  );

const users = await api.getUsers();
const newUser = await api.createUser({ name: "John", email: "john@example.com" });
```

## Combining Multiple APIs

```typescript
const api = xtraFetch()
  // Global middleware
  .with(exponentialBackoff({ initialDelay: 100 }))
  
  // JSON-RPC server
  .with(
    server("https://jsonrpc.example.com"),
    limiter({ rpm: 500 })
  )
  .with(
    jsonrpc({
      methods: {
        calculate: {
          arguments: z.tuple([z.number(), z.number()]),
          output: z.number()
        }
      }
    })
  )
  
  // REST server
  .with(
    server("https://rest.example.com"),
    limiter({ rpm: 1000 })
  )
  .with(
    restApi({
      methods: {
        getData: {
          path: "/data",
          method: "GET",
          output: z.string()
        }
      }
    })
  );

// Both APIs available!
const result = await api.calculate(5, 10);
const data = await api.getData();
```

## Available Matchers

- `server(...urls)` - Match by server origin
- `prefix(...paths)` - Match by URL path prefix
- `method(...methods)` - Match by HTTP method
- `and(...matchers)` - Combine with AND
- `or(...matchers)` - Combine with OR
- `not(matcher)` - Negate matcher
- `custom(fn)` - Custom predicate

## Available Middleware

- `baseUrl(url)` - Set base URL
- `headers(obj)` - Add headers
- `bearer(fn)` - Add bearer token
- `limiter(config)` - Rate limiting
- `exponentialBackoff(config)` - Retry with backoff
- `retry(config)` - Simple retry
- `timeout(ms)` - Request timeout
- `logger(config)` - Log requests/responses

## Type Safety

All types are inferred automatically:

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

// ✅ Correct
await api.add(5, 10);

// ❌ TypeScript error: Expected number, got string
await api.add("5", 10);

// ❌ TypeScript error: Expected 2 arguments, got 1
await api.add(5);
```

