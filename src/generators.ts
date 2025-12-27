/**
 * Method Generators - Create typed API methods
 * 
 * These generate typed methods on the XtraFetch client
 */

import type { MethodGenerator } from './types';
import type { z } from 'zod';

// ============================================================================
// JSON-RPC Method Generator
// ============================================================================

/**
 * JSON-RPC method definition
 */
export interface JsonRpcMethodDef<TArgs extends z.ZodTuple<any>, TOutput extends z.ZodType> {
  arguments: TArgs;
  output: TOutput;
}

/**
 * JSON-RPC methods configuration
 */
export type JsonRpcMethods = Record<string, JsonRpcMethodDef<any, any>>;

/**
 * Convert JSON-RPC method definitions to typed functions
 */
export type JsonRpcMethodsToFunctions<TMethods extends JsonRpcMethods> = {
  [K in keyof TMethods]: (
    ...args: z.infer<TMethods[K]['arguments']>
  ) => Promise<z.infer<TMethods[K]['output']>>;
};

/**
 * JSON-RPC generator configuration
 */
export interface JsonRpcConfig<TMethods extends JsonRpcMethods> {
  methods: TMethods;
  baseUrl?: string;
  version?: '2.0' | '1.0';
}

/**
 * Create a JSON-RPC method generator
 *
 * @example
 * .with(jsonrpc({
 *   methods: {
 *     add: {
 *       arguments: z.tuple([z.number(), z.number()]),
 *       output: z.number()
 *     }
 *   }
 * }))
 */

// ============================================================================
// REST API Method Generator
// ============================================================================

/**
 * REST API method definition
 */
export interface RestMethodDef<
  TBody extends z.ZodType | undefined,
  TOutput extends z.ZodType
> {
  path: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: TBody;
  query?: z.ZodType;
  output: TOutput;
}

/**
 * REST API methods configuration
 */
export type RestMethods = Record<string, RestMethodDef<any, any>>;

/**
 * Convert REST method definitions to typed functions
 */
export type RestMethodsToFunctions<TMethods extends RestMethods> = {
  [K in keyof TMethods]: TMethods[K]['body'] extends z.ZodType
    ? (body: z.infer<TMethods[K]['body']>) => Promise<z.infer<TMethods[K]['output']>>
    : TMethods[K]['query'] extends z.ZodType
    ? (query: z.infer<TMethods[K]['query']>) => Promise<z.infer<TMethods[K]['output']>>
    : () => Promise<z.infer<TMethods[K]['output']>>;
};

/**
 * REST API generator configuration
 */
export interface RestApiConfig<TMethods extends RestMethods> {
  methods: TMethods;
  baseUrl?: string;
}

/**
 * Create a REST API method generator
 *
 * @example
 * .with(restApi({
 *   methods: {
 *     getUser: {
 *       path: "/users/:id",
 *       method: "GET",
 *       output: z.object({ name: z.string() })
 *     }
 *   }
 * }))
 */

// ============================================================================
// Implementation stubs (to be implemented later)
// ============================================================================

export function jsonrpc<TMethods extends JsonRpcMethods>(
  _config: JsonRpcConfig<TMethods>
): MethodGenerator<JsonRpcMethodsToFunctions<TMethods>> {
  return {
    __methods: {} as JsonRpcMethodsToFunctions<TMethods>,
    generate: (_baseFetch: any) => {
      // TODO: Implementation
      return {} as JsonRpcMethodsToFunctions<TMethods>;
    }
  };
}

export function restApi<TMethods extends RestMethods>(
  _config: RestApiConfig<TMethods>
): MethodGenerator<RestMethodsToFunctions<TMethods>> {
  return {
    __methods: {} as RestMethodsToFunctions<TMethods>,
    generate: (_baseFetch: any) => {
      // TODO: Implementation
      return {} as RestMethodsToFunctions<TMethods>;
    }
  };
}

