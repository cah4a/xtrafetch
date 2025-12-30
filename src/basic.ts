import type {
   MaybePromise,
   XtraFetchContext,
   XtraFetchEvents,
   XtraFetchMiddleWare,
   XtraResponse,
} from "./types";

/**
 * Event handler type for a specific event
 */
export type EventHandler<K extends keyof XtraFetchEvents> = (
   data: XtraFetchEvents[K],
) => void;

/**
 * Event handlers map - maps event names to handlers
 */
export type EventHandlers = {
   [K in keyof XtraFetchEvents]?: EventHandler<K>;
};

/**
 * Event listener middleware - intercepts events and calls handlers.
 * Events are proxied to parent emit after handling.
 */
export function eventListener<T>(
   handlers: EventHandlers,
): XtraFetchMiddleWare<T> {
   return async (ctx: XtraFetchContext<T>): Promise<T> => {
      const originalEmit = ctx.emit;

      // Wrap emit to intercept events
      ctx.emit = <K extends keyof XtraFetchEvents>(
         event: K,
         data: XtraFetchEvents[K],
      ) => {
         // Call handler if registered for this event
         const handler = handlers[event] as EventHandler<K> | undefined;
         if (handler) {
            handler(data);
         }

         // Proxy to parent emit
         originalEmit(event, data);
      };

      return ctx.next();
   };
}

// Declare all middleware events
declare module "./types" {
   interface XtraFetchEvents {
      // Request lifecycle events
      "request:start": { url: string; method: string };
      "request:success": { status: number; duration: number };
      "request:error": {
         status?: number;
         networkError?: boolean;
         message: string;
      };
      // Limiter events
      "limiter:state": { capacity: number; queueLength: number };
      "limiter:waited": { waitTime: number };
      // Retry events
      "retry:attempt": { attempt: number; maxRetries: number; delay: number };
      "retry:exhausted": { attempts: number };
      // Alternatives events
      "alternatives:selected": { index: number; strategy: string };
   }
}

/**
 * Stats collected by the stats middleware
 */
export type ClientStats = {
   totalRequests: number;
   successfulRequests: number;
   failedRequests: number;
   networkErrors: number;
   serverErrors: number;
   clientErrors: number;
   totalRetries: number;
   averageDuration: number;
   inflightRequests: number;
   limiter?: {
      currentCapacity: number;
      queueLength: number;
      totalWaitTime: number;
   };
};

/**
 * Stats middleware - aggregates events into ClientStats.
 * Returns a tuple of [middleware, getStats function].
 */
export function stats<T>(): [XtraFetchMiddleWare<T>, () => ClientStats] {
   const clientStats: ClientStats = {
      totalRequests: 0,
      successfulRequests: 0,
      failedRequests: 0,
      networkErrors: 0,
      serverErrors: 0,
      clientErrors: 0,
      totalRetries: 0,
      averageDuration: 0,
      inflightRequests: 0,
   };

   let totalDuration = 0;

   // Event handler that updates stats
   const handleEvent = (event: string, data: unknown) => {
      switch (event) {
         case "request:start":
            clientStats.totalRequests++;
            clientStats.inflightRequests++;
            break;
         case "request:success": {
            const successData = data as XtraFetchEvents["request:success"];
            clientStats.successfulRequests++;
            clientStats.inflightRequests--;
            totalDuration += successData.duration;
            clientStats.averageDuration =
               totalDuration /
               (clientStats.successfulRequests + clientStats.failedRequests);
            break;
         }
         case "request:error": {
            const errorData = data as XtraFetchEvents["request:error"];
            clientStats.failedRequests++;
            clientStats.inflightRequests--;
            if (errorData.networkError) {
               clientStats.networkErrors++;
            } else if (errorData.status && errorData.status >= 500) {
               clientStats.serverErrors++;
            } else if (errorData.status && errorData.status >= 400) {
               clientStats.clientErrors++;
            }
            break;
         }
         case "retry:attempt":
            clientStats.totalRetries++;
            break;
         case "limiter:state": {
            const limiterData = data as XtraFetchEvents["limiter:state"];
            clientStats.limiter = {
               currentCapacity: limiterData.capacity,
               queueLength: limiterData.queueLength,
               totalWaitTime: clientStats.limiter?.totalWaitTime ?? 0,
            };
            break;
         }
         case "limiter:waited": {
            const waitData = data as XtraFetchEvents["limiter:waited"];
            if (clientStats.limiter) {
               clientStats.limiter.totalWaitTime += waitData.waitTime;
            }
            break;
         }
      }
   };

   const middleware: XtraFetchMiddleWare<T> = async (
      ctx: XtraFetchContext<T>,
   ) => {
      const originalEmit = ctx.emit;

      // Wrap emit to collect stats
      ctx.emit = <K extends keyof XtraFetchEvents>(
         event: K,
         data: XtraFetchEvents[K],
      ) => {
         handleEvent(event as string, data);
         // Proxy to parent emit
         originalEmit(event, data);
      };

      return ctx.next();
   };

   const getStats = (): ClientStats => ({ ...clientStats });

   return [middleware, getStats];
}

export function bearer<T>(
   token: () => MaybePromise<string>,
   refresh?: () => MaybePromise<void>,
): XtraFetchMiddleWare<T> {
   return async (ctx: XtraFetchContext<T>): Promise<T> => {
      const tokenValue = await token();
      ctx.headers = {
         ...ctx.headers,
         authorization: `Bearer ${tokenValue}`,
      };

      let result = await ctx.next();

      // If we have a refresh function and got a 401, try to refresh and retry
      if (refresh && isUnauthorizedResponse(result)) {
         await refresh();
         const newToken = await token();
         ctx.headers = {
            ...ctx.headers,
            authorization: `Bearer ${newToken}`,
         };
         result = await ctx.next();
      }

      return result;
   };
}

function isUnauthorizedResponse(result: unknown): boolean {
   if (typeof result === "object" && result !== null) {
      const r = result as XtraResponse;
      if (r.error && typeof r.error === "object" && "status" in r.error) {
         return (r.error as { status: number }).status === 401;
      }
   }
   return false;
}

export function baseUrl<T>(
   basePath: string,
   ...middleware: XtraFetchMiddleWare<T>[]
): XtraFetchMiddleWare<T> {
   return async (ctx: XtraFetchContext<T>): Promise<T> => {
      const fullUrl = ctx.url.startsWith("http")
         ? ctx.url
         : `${basePath}${ctx.url}`;
      ctx.url = fullUrl;

      // If no additional middleware, just call next
      if (middleware.length === 0) {
         return ctx.next();
      }

      // Compose middleware chain
      return composeMiddleware(middleware, ctx);
   };
}

/**
 * Compose multiple middleware into a single execution chain
 */
function composeMiddleware<T>(
   middleware: XtraFetchMiddleWare<T>[],
   ctx: XtraFetchContext<T>,
): Promise<T> {
   let index = 0;

   const dispatch = async (): Promise<T> => {
      if (index >= middleware.length) {
         // All middleware executed, call the original next
         return ctx.next();
      }

      const currentMiddleware = middleware[index++];
      // Share the same context object so mutations are visible
      const middlewareCtx: XtraFetchContext<T> = {
         get url() {
            return ctx.url;
         },
         set url(value: string) {
            ctx.url = value;
         },
         get method() {
            return ctx.method;
         },
         set method(value: string) {
            ctx.method = value;
         },
         get headers() {
            return ctx.headers;
         },
         set headers(value: Record<string, string>) {
            ctx.headers = value;
         },
         get body() {
            return ctx.body;
         },
         set body(value: BodyInit | undefined) {
            ctx.body = value;
         },
         get emit() {
            return ctx.emit;
         },
         set emit(value) {
            ctx.emit = value;
         },
         next: dispatch,
      };

      return currentMiddleware(middlewareCtx);
   };

   return dispatch();
}

export function headers<T>(headersInit: HeadersInit): XtraFetchMiddleWare<T> {
   const additionalHeaders: Record<string, string> = {};

   if (headersInit instanceof Headers) {
      headersInit.forEach((value, key) => {
         additionalHeaders[key] = value;
      });
   } else if (Array.isArray(headersInit)) {
      for (const [key, value] of headersInit) {
         additionalHeaders[key] = value;
      }
   } else {
      Object.assign(additionalHeaders, headersInit);
   }

   return async (ctx: XtraFetchContext<T>): Promise<T> => {
      ctx.headers = { ...ctx.headers, ...additionalHeaders };
      return ctx.next();
   };
}

export function statusCodes<T extends XtraResponse>(
   ...statuses: number[]
): XtraFetchMiddleWare<T> {
   return async (ctx: XtraFetchContext<T>): Promise<T> => {
      const result = await ctx.next();

      // If there's an error with a status code in the allowed list, treat it as success
      if (
         result.error &&
         typeof result.error === "object" &&
         "status" in result.error
      ) {
         const errorWithStatus = result.error as unknown as {
            status: number;
            body: unknown;
         };
         if (statuses.includes(errorWithStatus.status)) {
            // Convert error to success
            return {
               error: null,
               body: errorWithStatus.body,
            } as T;
         }
      }

      return result;
   };
}

export function parser<TOut>(
   contentType: string,
   parseFn: (response: Response) => MaybePromise<TOut>,
): XtraFetchMiddleWare<XtraResponse, XtraResponse<TOut>> {
   return async (
      ctx: XtraFetchContext<XtraResponse>,
   ): Promise<XtraResponse<TOut>> => {
      // Add content type to Accept header
      const existingAccept = ctx.headers.accept || "";
      if (!existingAccept.includes(contentType)) {
         ctx.headers.accept = existingAccept
            ? `${existingAccept},${contentType}`
            : contentType;
      }
      // Create a ResponseParser that checks content-type
      const responseParser = async (response: Response) => {
         const responseContentType = response.headers.get("content-type") || "";

         if (responseContentType.includes(contentType)) {
            const value = await parseFn(response);
            return { handled: true, value } as const;
         }

         return { handled: false } as const;
      };

      // Pass the parser down the chain
      // The result will be XtraResponse<TOut> because our parser returns TOut
      return (await ctx.next(responseParser)) as never;
   };
}

export type ExponentialBackoffOptions = {
   maxRetries?: number;
   initialDelay?: number;
   maxDelay?: number;
   shouldRetry?: (error: unknown) => boolean;
};

export function exponentialBackoff<T>(
   options: ExponentialBackoffOptions = {},
): XtraFetchMiddleWare<T> {
   const {
      maxRetries = 3,
      initialDelay = 1000,
      maxDelay = 30000,
      shouldRetry = defaultShouldRetry,
   } = options;

   return async (ctx: XtraFetchContext<T>): Promise<T> => {
      let lastResult: T | undefined;
      let lastError: unknown;

      for (let attempt = 0; attempt <= maxRetries; attempt++) {
         try {
            const result = await ctx.next();

            // Check if we should retry based on the result
            if (attempt < maxRetries && shouldRetry(result)) {
               lastResult = result;
               const delay = calculateDelay(
                  attempt + 1,
                  initialDelay,
                  maxDelay,
               );

               // Emit retry event
               ctx.emit("retry:attempt", {
                  attempt: attempt + 1,
                  maxRetries,
                  delay,
               });

               await sleep(delay);
               continue;
            }

            return result;
         } catch (error) {
            lastError = error;

            // If we've exhausted retries, throw the error
            if (attempt >= maxRetries) {
               ctx.emit("retry:exhausted", { attempts: attempt + 1 });
               throw error;
            }

            const delay = calculateDelay(attempt + 1, initialDelay, maxDelay);

            // Emit retry event
            ctx.emit("retry:attempt", {
               attempt: attempt + 1,
               maxRetries,
               delay,
            });

            // Retry on network errors
            await sleep(delay);
         }
      }

      // If we got here, we exhausted retries with a result that should be retried
      // Return the last result
      if (lastResult !== undefined) {
         ctx.emit("retry:exhausted", { attempts: maxRetries + 1 });
         return lastResult;
      }

      // This should never be reached, but TypeScript needs it
      throw lastError;
   };
}

function defaultShouldRetry(result: unknown): boolean {
   if (typeof result === "object" && result !== null) {
      const r = result as XtraResponse;
      if (r.error) {
         // Retry on network errors (Error objects without status)
         if (r.error instanceof Error && !("status" in r.error)) {
            return true;
         }
         // Retry on 5xx errors and 429 (Too Many Requests)
         if (typeof r.error === "object" && "status" in r.error) {
            const status = (r.error as { status: number }).status;
            return status >= 500 || status === 429;
         }
      }
   }
   return false;
}

function calculateDelay(
   attempt: number,
   initialDelay: number,
   maxDelay: number,
): number {
   const delay = initialDelay * 2 ** (attempt - 1);
   return Math.min(delay, maxDelay);
}

function sleep(ms: number): Promise<void> {
   return new Promise((resolve) => setTimeout(resolve, ms));
}

export type LimiterOptions = {
   requestsPerSecond?: number;
   requestsPerMinute?: number;
};

export type AlternativesStrategy =
   | "round-robin"
   | "least-loaded"
   | "least-inflight"
   | "healthiest";

export type AlternativesOptions = {
   strategy?: AlternativesStrategy;
};

type AlternativeState = {
   limiterCapacity: number;
   limiterQueueLength: number;
   inflightRequests: number;
   successCount: number;
   errorCount: number;
};

/**
 * Alternatives middleware - rotates through multiple middleware chains.
 * Supports different selection strategies: round-robin, least-loaded, least-inflight, healthiest.
 */
export function alternatives<T>(
   chains: XtraFetchMiddleWare<T>[],
   options: AlternativesOptions = {},
): XtraFetchMiddleWare<T> {
   const { strategy = "round-robin" } = options;

   if (chains.length === 0) {
      throw new Error("alternatives requires at least one middleware chain");
   }

   // Track state for each alternative
   const chainStates: AlternativeState[] = chains.map(() => ({
      limiterCapacity: Number.MAX_SAFE_INTEGER,
      limiterQueueLength: 0,
      inflightRequests: 0,
      successCount: 0,
      errorCount: 0,
   }));

   let roundRobinIndex = 0;

   const selectAlternative = (): number => {
      switch (strategy) {
         case "round-robin": {
            const idx = roundRobinIndex;
            roundRobinIndex = (roundRobinIndex + 1) % chains.length;
            return idx;
         }
         case "least-loaded":
            // Pick alternative with most limiter capacity
            return chainStates.reduce(
               (best, state, idx) =>
                  state.limiterCapacity > chainStates[best].limiterCapacity
                     ? idx
                     : best,
               0,
            );
         case "least-inflight":
            // Pick alternative with fewest inflight requests
            return chainStates.reduce(
               (best, state, idx) =>
                  state.inflightRequests < chainStates[best].inflightRequests
                     ? idx
                     : best,
               0,
            );
         case "healthiest": {
            // Pick alternative with best success rate
            const getSuccessRate = (state: AlternativeState) => {
               const total = state.successCount + state.errorCount;
               return total === 0 ? 1 : state.successCount / total;
            };
            return chainStates.reduce(
               (best, state, idx) =>
                  getSuccessRate(state) > getSuccessRate(chainStates[best])
                     ? idx
                     : best,
               0,
            );
         }
         default:
            return 0;
      }
   };

   return async (ctx: XtraFetchContext<T>): Promise<T> => {
      const selectedIndex = selectAlternative();
      const chainState = chainStates[selectedIndex];
      const selectedMiddleware = chains[selectedIndex];

      chainState.inflightRequests++;

      // Emit selection event
      ctx.emit("alternatives:selected", { index: selectedIndex, strategy });

      // Create context that intercepts events for this chain
      const originalEmit = ctx.emit;
      const altCtx: XtraFetchContext<T> = {
         get url() {
            return ctx.url;
         },
         set url(value: string) {
            ctx.url = value;
         },
         get method() {
            return ctx.method;
         },
         set method(value: string) {
            ctx.method = value;
         },
         get headers() {
            return ctx.headers;
         },
         set headers(value: Record<string, string>) {
            ctx.headers = value;
         },
         get body() {
            return ctx.body;
         },
         set body(value: BodyInit | undefined) {
            ctx.body = value;
         },
         emit: <K extends keyof XtraFetchEvents>(
            event: K,
            data: XtraFetchEvents[K],
         ) => {
            // Update chain state based on events
            switch (event as string) {
               case "limiter:state": {
                  const d = data as XtraFetchEvents["limiter:state"];
                  chainState.limiterCapacity = d.capacity;
                  chainState.limiterQueueLength = d.queueLength;
                  break;
               }
               case "request:success":
                  chainState.successCount++;
                  chainState.inflightRequests--;
                  break;
               case "request:error":
                  chainState.errorCount++;
                  chainState.inflightRequests--;
                  break;
            }

            // Proxy to parent with alternative index
            originalEmit(event, data);
         },
         next: ctx.next,
      };

      try {
         return await composeMiddleware([selectedMiddleware], altCtx);
      } catch (error) {
         chainState.errorCount++;
         chainState.inflightRequests--;
         throw error;
      }
   };
}

/**
 * Rate limiter middleware using token bucket algorithm with queue
 */
export function limiter<T>(options: LimiterOptions): XtraFetchMiddleWare<T> {
   const { requestsPerSecond, requestsPerMinute } = options;

   if (!requestsPerSecond && !requestsPerMinute) {
      throw new Error(
         "limiter requires either requestsPerSecond or requestsPerMinute",
      );
   }

   // Convert to requests per second
   const rps = requestsPerSecond ?? (requestsPerMinute as number) / 60;

   // Token bucket state
   let tokens = rps; // Start with full bucket
   let lastRefill = Date.now();
   const queue: Array<() => void> = [];
   let processing = false;

   const refillTokens = () => {
      const now = Date.now();
      const timePassed = (now - lastRefill) / 1000; // in seconds
      const tokensToAdd = timePassed * rps;

      tokens = Math.min(rps, tokens + tokensToAdd);
      lastRefill = now;
   };

   const processQueue = async () => {
      if (processing || queue.length === 0) {
         return;
      }

      processing = true;

      while (queue.length > 0) {
         refillTokens();

         if (tokens >= 1) {
            tokens -= 1;
            const resolve = queue.shift();
            resolve?.();
         } else {
            // Wait for next token
            const waitTime = ((1 - tokens) / rps) * 1000;
            await sleep(waitTime);
         }
      }

      processing = false;
   };

   const waitForToken = (): Promise<void> => {
      return new Promise((resolve) => {
         queue.push(resolve);
         processQueue();
      });
   };

   return async (ctx: XtraFetchContext<T>): Promise<T> => {
      // Emit current state before waiting
      ctx.emit("limiter:state", {
         capacity: tokens,
         queueLength: queue.length,
      });

      const waitStart = Date.now();
      await waitForToken();
      const waitTime = Date.now() - waitStart;

      // Emit wait time if we had to wait
      if (waitTime > 0) {
         ctx.emit("limiter:waited", { waitTime });
      }

      // Emit updated state after acquiring token
      ctx.emit("limiter:state", {
         capacity: tokens,
         queueLength: queue.length,
      });

      return ctx.next();
   };
}
