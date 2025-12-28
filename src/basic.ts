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

export function baseUrl<T>(basePath: string): XtraFetchMiddleWare<T> {
   return async (ctx: XtraFetchContext<T>): Promise<T> => {
      const fullUrl = ctx.url.startsWith("http")
         ? ctx.url
         : `${basePath}${ctx.url}`;
      ctx.url = fullUrl;
      return ctx.next();
   };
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

export function parser<O>(
   _contentType: string,
   _parserFn: (response: Response) => MaybePromise<O>,
): XtraFetchMiddleWare<O> {
   return async (ctx: XtraFetchContext<O>): Promise<O> => {
      // This would need access to the raw response to parse it
      return ctx.next();
   };
}
