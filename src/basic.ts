import type {
   MaybePromise,
   XtraFetchContext,
   XtraFetchMiddleWare,
   XtraResponse,
} from "./types";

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
               await sleep(calculateDelay(attempt + 1, initialDelay, maxDelay));
               continue;
            }

            return result;
         } catch (error) {
            lastError = error;

            // If we've exhausted retries, throw the error
            if (attempt >= maxRetries) {
               throw error;
            }

            // Retry on network errors
            await sleep(calculateDelay(attempt + 1, initialDelay, maxDelay));
         }
      }

      // If we got here, we exhausted retries with a result that should be retried
      // Return the last result
      if (lastResult !== undefined) {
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

/**
 * Alternatives middleware - rotates through multiple middleware chains using round-robin
 */
export function alternatives<T>(
   chains: XtraFetchMiddleWare<T>[],
): XtraFetchMiddleWare<T> {
   if (chains.length === 0) {
      throw new Error("alternatives requires at least one middleware chain");
   }

   let currentIndex = 0;

   return async (ctx: XtraFetchContext<T>): Promise<T> => {
      // Select next middleware chain using round-robin
      const selectedMiddleware = chains[currentIndex];
      currentIndex = (currentIndex + 1) % chains.length;

      // Execute the selected middleware chain
      return composeMiddleware([selectedMiddleware], ctx);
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
      await waitForToken();
      return ctx.next();
   };
}
