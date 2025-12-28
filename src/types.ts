/**
 * XtraFetch Type System
 *
 * Core design principles:
 * 1. Middleware can be conditional (matched by server, prefix, etc.)
 * 2. Method generators (jsonrpc, restApi) add typed methods to the client
 * 3. All types are inferred - no manual type annotations needed
 * 4. Middleware composes in a type-safe way
 */

// ============================================================================
// Core Context - The request/response context passed through middleware
// ============================================================================

export interface FetchContext {
  request: Request;
  response?: Response;
  metadata: {
    url: URL;
    method: string;
    [key: string]: unknown;
  };
}

// ============================================================================
// Middleware System
// ============================================================================

/**
 * A middleware function that can modify the context
 * Returns the modified context or void (for side effects only)
 */
export type MiddlewareFunction = (
  context: FetchContext,
  next: () => Promise<FetchContext>
) => Promise<FetchContext>;

/**
 * A matcher determines if middleware should apply to a request
 */
export type Matcher = (context: FetchContext) => boolean;

/**
 * Middleware can be:
 * - A simple function (always applies)
 * - A tuple of [matcher, ...functions] (conditional)
 */
export type Middleware =
  | MiddlewareFunction
  | readonly [Matcher, ...MiddlewareFunction[]];

// ============================================================================
// Method Generators - Add typed methods to the client
// ============================================================================

/**
 * A method generator creates new methods on the client
 * It returns an object with method names as keys and their implementations
 */
export interface MethodGenerator<TMethods extends Record<string, any>> {
  readonly __methods: TMethods;
  generate(baseFetch: (context: FetchContext) => Promise<Response>): TMethods;
}

// ============================================================================
// XtraFetch Client - The main fluent API
// ============================================================================

/**
 * The main XtraFetch client interface
 * TMethods accumulates all methods added by generators
 */
export interface XtraFetchClient<TMethods extends Record<string, any> = {}> {
  /**
   * Add middleware or method generators
   * - If args are middleware, returns same client type
   * - If args include a method generator, returns client with new methods
   */
  with<TNewMethods extends Record<string, any>>(
    ...args: readonly [MethodGenerator<TNewMethods>, ...Middleware[]]
  ): XtraFetch<TMethods & TNewMethods>;

  with(
    matcher: Matcher,
    ...middleware: readonly MiddlewareFunction[]
  ): XtraFetch<TMethods>;

  with(
    ...middleware: readonly MiddlewareFunction[]
  ): XtraFetch<TMethods>;

  /**
   * Raw fetch method - always available
   */
  fetch<T = unknown, E = Error>(input: RequestInfo, init?: RequestInit): Promise<{ error: null, data: T } | { error: E, data: null }>;
}

/**
 * Merge methods into the client type
 * This makes myApi.myMethod() work
 */
export type XtraFetch<TMethods extends Record<string, any> = {}> =
  XtraFetchClient<TMethods> & TMethods;

// ============================================================================
// Helper Types for Method Generators
// ============================================================================

/**
 * Extract the methods type from a MethodGenerator
 */
export type ExtractMethods<T> = T extends MethodGenerator<infer M> ? M : never;

/**
 * Check if an argument is a MethodGenerator
 */
export type IsMethodGenerator<T> = T extends MethodGenerator<any> ? true : false;

/**
 * Extract all MethodGenerators from a tuple and merge their methods
 */
export type ExtractAllMethods<T extends readonly any[]> =
  T extends readonly [infer First, ...infer Rest]
    ? (First extends MethodGenerator<infer M> ? M : {}) & ExtractAllMethods<Rest>
    : {};

