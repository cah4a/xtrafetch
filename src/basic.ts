import { composeMiddleware } from "./middleware";
import { responseError } from "./response";
import type {
   Json,
   MaybePromise,
   XtraFetchContext,
   XtraFetchMiddleWare,
   XtraResponse,
} from "./types";
import { joinBaseUrl } from "./url";

export function bearer<T = XtraResponse<Json>>(
   token: () => MaybePromise<string>,
   refresh?: () => MaybePromise<void>,
): XtraFetchMiddleWare<T> {
   return async (ctx: XtraFetchContext<T>): Promise<T> => {
      setBearerToken(ctx, await token());

      let result = await ctx.next();

      if (refresh && isUnauthorizedResponse(result)) {
         await refresh();
         setBearerToken(ctx, await token());
         result = await ctx.next();
      }

      return result;
   };
}

function setBearerToken<T>(ctx: XtraFetchContext<T>, token: string) {
   ctx.headers = { ...ctx.headers, authorization: `Bearer ${token}` };
}

function isUnauthorizedResponse(result: unknown): boolean {
   const error = responseError(result);
   return error !== undefined && "status" in error && error.status === 401;
}

export function baseUrl<T = XtraResponse<Json>>(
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

export function headers<T = XtraResponse<Json>>(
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

export function statusCodes(...statuses: number[]) {
   return async <T extends XtraResponse>(
      ctx: XtraFetchContext<T>,
   ): Promise<T | XtraResponse<Json>> => {
      const result = await ctx.next();
      if (
         result.success ||
         result.error instanceof Error ||
         !("status" in result.error) ||
         !statuses.includes(result.error.status)
      ) {
         return result;
      }

      return {
         success: true,
         error: null,
         body: result.error.body,
         response: result.response,
      };
   };
}

export function parser<TOut>(
   contentType: string,
   parseFn: (response: Response) => MaybePromise<TOut>,
) {
   const parsedByResponse = new WeakMap<Response, { body: TOut }>();

   return async <T extends XtraResponse>(
      ctx: XtraFetchContext<T>,
   ): Promise<T | XtraResponse<TOut>> => {
      const accept = ctx.headers.accept || "";
      if (!accept.includes(contentType)) {
         ctx.headers.accept = accept ? `${accept},${contentType}` : contentType;
      }

      const result = await ctx.next(async (response) => {
         const received = response.headers.get("content-type") || "";
         if (!received.includes(contentType)) {
            return { handled: false };
         }

         parsedByResponse.set(response, { body: await parseFn(response) });
         return { handled: true, value: null };
      });

      const { response } = result;
      const parsed = response && parsedByResponse.get(response);
      if (!result.success || !parsed) {
         return result;
      }

      return { success: true, error: null, body: parsed.body, response };
   };
}
