import { composeMiddleware } from "./middleware";
import type {
   MaybePromise,
   XtraFetchContext,
   XtraFetchMiddleWare,
   XtraResponse,
} from "./types";
import { joinBaseUrl } from "./url";

export function bearer<T = XtraResponse>(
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
   const error = responseError(result);
   return error !== undefined && "status" in error && error.status === 401;
}

function responseError(result: unknown): object | undefined {
   if (typeof result !== "object" || result === null || !("error" in result)) {
      return undefined;
   }
   const { error } = result;
   return typeof error === "object" && error !== null ? error : undefined;
}

export function baseUrl<T = XtraResponse>(
   basePath: string,
   ...middleware: XtraFetchMiddleWare<T>[]
): XtraFetchMiddleWare<T> {
   return async (ctx: XtraFetchContext<T>): Promise<T> => {
      ctx.url = joinBaseUrl(basePath, ctx.url);

      if (middleware.length === 0) {
         return ctx.next();
      }

      return composeMiddleware(middleware, ctx);
   };
}

export function headers<T = XtraResponse>(
   headersInit: HeadersInit,
): XtraFetchMiddleWare<T> {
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

export function exponentialBackoff<T = XtraResponse>(
   options: ExponentialBackoffOptions = {},
): XtraFetchMiddleWare<T> {
   const {
      maxRetries = 3,
      initialDelay = 1000,
      maxDelay = 30000,
      shouldRetry = defaultShouldRetry,
   } = options;

   return async (ctx: XtraFetchContext<T>): Promise<T> => {
      const signal = ctx.init?.signal;
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
         const lastAttempt = attempt >= maxRetries;
         const delay = calculateDelay(attempt + 1, initialDelay, maxDelay);
         try {
            const result = await ctx.next();
            if (lastAttempt || signal?.aborted || !shouldRetry(result)) {
               return result;
            }

            await sleep(delay, signal);
            if (signal?.aborted) {
               return result;
            }
         } catch (error) {
            if (lastAttempt) {
               throw error;
            }

            await sleep(delay, signal);
            if (signal?.aborted) {
               throw error;
            }
         }
      }

      throw new Error("unreachable");
   };
}

function defaultShouldRetry(result: unknown): boolean {
   const error = responseError(result);
   if (error === undefined) {
      return false;
   }
   if (!("status" in error)) {
      return error instanceof Error;
   }
   const { status } = error;
   return typeof status === "number" && (status >= 500 || status === 429);
}

function calculateDelay(
   attempt: number,
   initialDelay: number,
   maxDelay: number,
): number {
   const delay = initialDelay * 2 ** (attempt - 1);
   return Math.min(delay, maxDelay);
}

function sleep(ms: number, signal?: AbortSignal | null): Promise<void> {
   return new Promise((resolve) => {
      if (signal?.aborted) {
         resolve();
         return;
      }

      const timer = setTimeout(finish, ms);
      signal?.addEventListener("abort", finish, { once: true });

      function finish() {
         clearTimeout(timer);
         signal?.removeEventListener("abort", finish);
         resolve();
      }
   });
}
