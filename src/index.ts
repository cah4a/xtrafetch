/**
 * XtraFetch - A composable, type-safe HTTP client
 *
 * @packageDocumentation
 */

// Core
export { xtraFetch } from './client';
export type {
  XtraFetch,
  XtraFetchClient,
  FetchContext,
  Middleware,
  MiddlewareFunction,
  Matcher,
  MethodGenerator
} from './types';

// Matchers
export {
  server,
  prefix,
  method,
  custom,
  and,
  or,
  not
} from './matchers';

// Middleware
export {
  baseUrl,
  headers,
  bearer,
  limiter,
  exponentialBackoff,
  retry,
  timeout,
  logger
} from './middleware';
export type { LimiterConfig, BackoffConfig } from './middleware';

// Generators
export { jsonrpc, restApi } from './generators';
export type {
  JsonRpcMethodDef,
  JsonRpcMethods,
  JsonRpcConfig,
  RestMethodDef,
  RestMethods,
  RestApiConfig
} from './generators';
