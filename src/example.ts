/**
 * XtraFetch Usage Examples
 * 
 * This file demonstrates the type system and API design
 * All types should be inferred - no manual annotations needed!
 */

import { xtraFetch } from './client';
import { server, prefix, method, and, or, not } from './matchers';
import { 
  baseUrl, 
  headers, 
  bearer, 
  limiter, 
  exponentialBackoff,
  timeout,
  logger 
} from './middleware';
import { jsonrpc, restApi } from './generators';
import { z } from 'zod';

// ============================================================================
// Example 1: Basic Usage with Conditional Middleware
// ============================================================================

const api1 = xtraFetch()
  // Global middleware - applies to all requests
  .with(exponentialBackoff({ initialDelay: 100, maxRetries: 3 }))
  .with(timeout(5000))
  
  // Conditional middleware - only for specific server
  .with(
    server("https://api.example.com"),
    limiter({ rps: 10 }),
    headers({ "X-API-Key": "secret" })
  )
  
  // Different limits for different server
  .with(
    server("https://api2.example.com"),
    limiter({ rpm: 500 }),
    bearer(() => "token123")
  );

// Can still use raw fetch
const _response1 = await api1.fetch("https://api.example.com/test");

// ============================================================================
// Example 2: JSON-RPC with Typed Methods
// ============================================================================

const jsonRpcApi = xtraFetch()
  .with(
    server("https://jsonrpc.example.com"),
    baseUrl("https://jsonrpc.example.com"),
    limiter({ rpm: 500 })
  )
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
            name: z.string(),
            email: z.string()
          })
        },
        updateUser: {
          arguments: z.tuple([
            z.string(),
            z.object({
              name: z.string().optional(),
              email: z.string().optional()
            })
          ]),
          output: z.boolean()
        }
      }
    })
  );

// Type-safe method calls!
const _sum = await jsonRpcApi.add(5, 10);  // Type: number
const _user = await jsonRpcApi.getUser("user123");  // Type: { id: string, name: string, email: string }
const _updated = await jsonRpcApi.updateUser("user123", { name: "New Name" });  // Type: boolean

// TypeScript errors:
// jsonRpcApi.add("5", 10);  // Error: Expected number, got string
// jsonRpcApi.getUser(123);  // Error: Expected string, got number

// ============================================================================
// Example 3: REST API with Typed Methods
// ============================================================================

const restApiClient = xtraFetch()
  .with(
    server("https://rest.example.com"),
    baseUrl("https://rest.example.com"),
    limiter({ rps: 20 })
  )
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
            id: z.string(),
            name: z.string(),
            email: z.string()
          })
        },
        deleteUser: {
          path: "/users/:id",
          method: "DELETE",
          output: z.boolean()
        }
      }
    })
  );

// Type-safe REST calls!
const _users = await restApiClient.getUsers();  // Type: Array<{ id: string, name: string }>
const _newUser = await restApiClient.createUser({
  name: "John",
  email: "john@example.com"
});  // Type: { id: string, name: string, email: string }
const _deleted = await restApiClient.deleteUser();  // Type: boolean

// ============================================================================
// Example 4: Multiple APIs Combined
// ============================================================================

const multiApi = xtraFetch()
  // Global settings
  .with(exponentialBackoff({ initialDelay: 100 }))
  .with(logger({ logBody: false }))

  // JSON-RPC API
  .with(
    server("https://jsonrpc.example.com"),
    limiter({ rpm: 500 }),
    headers({ "X-Service": "jsonrpc" })
  )
  .with(
    jsonrpc({
      methods: {
        calculate: {
          arguments: z.tuple([z.string(), z.number(), z.number()]),
          output: z.number()
        }
      }
    })
  )

  // REST API
  .with(
    server("https://rest.example.com"),
    limiter({ rpm: 1000 }),
    headers({ "X-Service": "rest" })
  )
  .with(
    restApi({
      methods: {
        getData: {
          path: "/data",
          method: "GET",
          output: z.object({ value: z.string() })
        }
      }
    })
  );

// Both APIs available on same client!
const _calcResult = await multiApi.calculate("add", 5, 10);  // Type: number
const _data = await multiApi.getData();  // Type: { value: string }

// ============================================================================
// Example 5: Advanced Matcher Combinations
// ============================================================================

const _advancedApi = xtraFetch()
  // Apply to multiple servers
  .with(
    or(
      server("https://api1.example.com"),
      server("https://api2.example.com")
    ),
    bearer(() => "shared-token")
  )

  // Apply to specific paths on specific server
  .with(
    and(
      server("https://api1.example.com"),
      prefix("/admin")
    ),
    headers({ "X-Admin": "true" }),
    limiter({ rps: 5 })  // Stricter limit for admin endpoints
  )

  // Apply to all POST/PUT/PATCH requests
  .with(
    method("POST", "PUT", "PATCH"),
    headers({ "Content-Type": "application/json" })
  )

  // Apply to everything EXCEPT public API
  .with(
    not(server("https://public.example.com")),
    timeout(10000)
  );

// ============================================================================
// Example 6: Prefix-based Routing
// ============================================================================

const _versionedApi = xtraFetch()
  .with(baseUrl("https://api.example.com"))

  // v1 endpoints - legacy, slower limits
  .with(
    prefix("/api/v1"),
    headers({ "X-API-Version": "1" }),
    limiter({ rpm: 100 })
  )

  // v2 endpoints - modern, faster limits
  .with(
    prefix("/api/v2"),
    headers({ "X-API-Version": "2" }),
    limiter({ rpm: 1000 })
  )

  .with(
    restApi({
      methods: {
        // This will use v2 limits
        getUserV2: {
          path: "/api/v2/users/:id",
          method: "GET",
          output: z.object({ id: z.string(), name: z.string() })
        }
      }
    })
  );

