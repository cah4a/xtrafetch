/**
 * XtraFetch Client Implementation
 * 
 * The main factory and client implementation
 */

import type {
  XtraFetch,
  XtraFetchClient,
  Middleware,
  MiddlewareFunction,
  Matcher,
  MethodGenerator,
  FetchContext
} from './types';

// ============================================================================
// Type Guards
// ============================================================================

function isMethodGenerator(arg: any): arg is MethodGenerator<any> {
  return arg && typeof arg === 'object' && '__methods' in arg && 'generate' in arg;
}

// ============================================================================
// Client Implementation
// ============================================================================

class XtraFetchClientImpl<TMethods extends Record<string, any> = {}> 
  implements XtraFetchClient<TMethods> {
  
  private middlewares: Middleware[] = [];
  private methods: TMethods = {} as TMethods;
  
  constructor(
    private fetchImpl: typeof fetch = globalThis.fetch
  ) {}

  /**
   * Add middleware and/or method generators
   */
  with(...args: any[]): any {
    // Check if first arg is a method generator
    if (args.length > 0 && isMethodGenerator(args[0])) {
      const generator = args[0] as MethodGenerator<any>;
      const additionalMiddleware = args.slice(1) as MiddlewareFunction[];

      // Create new client with combined methods
      const newClient = new XtraFetchClientImpl<TMethods & typeof generator.__methods>(
        this.fetchImpl
      );

      // Copy existing middleware and methods
      newClient.middlewares = [...this.middlewares, ...additionalMiddleware];
      newClient.methods = { ...this.methods };

      // Generate and add new methods
      const newMethods = generator.generate(this.createBaseFetch(newClient.middlewares));
      Object.assign(newClient.methods, newMethods);

      return newClient.toProxy();
    }

    // Check if first arg is a matcher (conditional middleware)
    if (args.length > 1 && typeof args[0] === 'function') {
      const matcher = args[0] as Matcher;
      const middlewareFns = args.slice(1) as MiddlewareFunction[];

      const newClient = new XtraFetchClientImpl<TMethods>(this.fetchImpl);
      newClient.middlewares = [...this.middlewares, [matcher, ...middlewareFns] as Middleware];
      newClient.methods = { ...this.methods };

      return newClient.toProxy();
    }

    // Just middleware, no new methods
    const newClient = new XtraFetchClientImpl<TMethods>(this.fetchImpl);
    newClient.middlewares = [...this.middlewares, ...(args as MiddlewareFunction[])];
    newClient.methods = { ...this.methods };

    return newClient.toProxy();
  }

  /**
   * Raw fetch method
   */
  async fetch(input: RequestInfo, init?: RequestInit): Promise<Response> {
    const request = new Request(input, init);
    const context: FetchContext = {
      request,
      metadata: {
        url: new URL(request.url),
        method: request.method,
      }
    };
    
    const finalContext = await this.executeMiddleware(context);
    return finalContext.response || this.fetchImpl(finalContext.request);
  }

  /**
   * Execute middleware chain
   */
  private async executeMiddleware(context: FetchContext): Promise<FetchContext> {
    let index = 0;

    const next = async (): Promise<FetchContext> => {
      if (index >= this.middlewares.length) {
        // End of chain - execute fetch
        const response = await this.fetchImpl(context.request);
        return { ...context, response };
      }

      const middleware = this.middlewares[index++];

      // Check if it's conditional middleware [matcher, ...fns]
      if (Array.isArray(middleware)) {
        const [matcher, ...fns] = middleware;

        if (matcher(context)) {
          // Matcher passed - execute these middleware functions
          for (const fn of fns) {
            context = await fn(context, next);
          }
        }

        return next();
      }

      // Simple middleware function (MiddlewareFunction)
      return (middleware as MiddlewareFunction)(context, next);
    };

    return next();
  }

  /**
   * Create a base fetch function for method generators
   */
  private createBaseFetch(_middlewares: Middleware[]) {
    return async (context: FetchContext): Promise<Response> => {
      const finalContext = await this.executeMiddleware(context);
      return finalContext.response || this.fetchImpl(finalContext.request);
    };
  }

  /**
   * Create a proxy that merges client methods with generated methods
   */
  private toProxy(): XtraFetch<TMethods> {
    return new Proxy(this, {
      get(target, prop, receiver) {
        // Check if it's a generated method
        if (typeof prop === 'string' && prop in target.methods) {
          return target.methods[prop as keyof TMethods];
        }

        // Otherwise return from the client itself
        return Reflect.get(target, prop, receiver);
      }
    }) as unknown as XtraFetch<TMethods>;
  }
}

// ============================================================================
// Factory Function
// ============================================================================

/**
 * Create a new XtraFetch client
 * 
 * @example
 * const api = xtraFetch()
 *   .with(baseUrl("https://api.example.com"))
 *   .with(jsonrpc({ methods: { ... } }))
 */
export function xtraFetch(fetchImpl?: typeof fetch): XtraFetch {
  const client = new XtraFetchClientImpl(fetchImpl);
  return client['toProxy']();
}

