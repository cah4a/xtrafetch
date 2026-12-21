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
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
         try {
            const result = await ctx.next();

            // Check if we should retry based on the result
            if (attempt < maxRetries && shouldRetry(result)) {
               const delay = calculateDelay(
                  attempt + 1,
                  initialDelay,
                  maxDelay,
               );

               await sleep(delay);
               continue;
            }

            return result;
         } catch (error) {
            if (attempt >= maxRetries) {
               throw error;
            }

            const delay = calculateDelay(attempt + 1, initialDelay, maxDelay);
            await sleep(delay);
         }
      }

      throw new Error("unreachable");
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
