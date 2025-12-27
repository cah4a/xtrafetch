/**
 * Type Tests - Verify type inference works correctly
 * 
 * These tests use expectTypeOf from vitest to verify types at compile time
 */

import { describe, it, expectTypeOf } from 'vitest';
import { xtraFetch } from './client';
import { server, prefix } from './matchers';
import { baseUrl, headers, limiter } from './middleware';
import { jsonrpc, restApi } from './generators';
import { z } from 'zod';

describe('XtraFetch Type System', () => {
  
  it('should infer basic fetch return type', () => {
    const api = xtraFetch();
    
    expectTypeOf(api.fetch).toBeFunction();
    expectTypeOf(api.fetch).returns.resolves.toEqualTypeOf<Response>();
  });

  it('should preserve type through middleware chain', () => {
    const api = xtraFetch()
      .with(baseUrl("https://api.example.com"))
      .with(headers({ "X-Test": "value" }))
      .with(limiter({ rps: 10 }));
    
    expectTypeOf(api.fetch).toBeFunction();
    expectTypeOf(api.fetch).returns.resolves.toEqualTypeOf<Response>();
  });

  it('should preserve type through conditional middleware', () => {
    const api = xtraFetch()
      .with(server("https://api.example.com"), limiter({ rps: 10 }))
      .with(prefix("/api"), headers({ "X-API": "true" }));
    
    expectTypeOf(api.fetch).toBeFunction();
  });

  it('should infer JSON-RPC method types', () => {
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
                name: z.string(),
                email: z.string()
              })
            }
          }
        })
      );

    // Verify method exists
    expectTypeOf(api.add).toBeFunction();
    expectTypeOf(api.getUser).toBeFunction();

    // Verify parameter types
    expectTypeOf(api.add).parameters.toEqualTypeOf<[number, number]>();
    expectTypeOf(api.getUser).parameters.toEqualTypeOf<[string]>();

    // Verify return types
    expectTypeOf(api.add).returns.resolves.toEqualTypeOf<number>();
    expectTypeOf(api.getUser).returns.resolves.toEqualTypeOf<{
      id: string;
      name: string;
      email: string;
    }>();
  });

  it('should infer REST API method types', () => {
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
                id: z.string(),
                name: z.string(),
                email: z.string()
              })
            }
          }
        })
      );

    // Verify methods exist
    expectTypeOf(api.getUsers).toBeFunction();
    expectTypeOf(api.createUser).toBeFunction();

    // Verify parameter types
    expectTypeOf(api.getUsers).parameters.toEqualTypeOf<[]>();
    expectTypeOf(api.createUser).parameters.toEqualTypeOf<[{
      name: string;
      email: string;
    }]>();

    // Verify return types
    expectTypeOf(api.getUsers).returns.resolves.toEqualTypeOf<Array<{
      id: string;
      name: string;
    }>>();
    expectTypeOf(api.createUser).returns.resolves.toEqualTypeOf<{
      id: string;
      name: string;
      email: string;
    }>();
  });

  it('should combine multiple method generators', () => {
    const api = xtraFetch()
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

    // Both methods should exist
    expectTypeOf(api.calculate).toBeFunction();
    expectTypeOf(api.getData).toBeFunction();

    // Verify types
    expectTypeOf(api.calculate).returns.resolves.toEqualTypeOf<number>();
    expectTypeOf(api.getData).returns.resolves.toEqualTypeOf<string>();
  });
});

