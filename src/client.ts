import { type Executor, wrapMiddleware } from "./middleware";
import { NetworkError } from "./response";
import type {
   MiddlewareArgs,
   ResponseParser,
   Saga,
   SagaFetch,
   XtraFetch,
   XtraFetchContext,
   XtraFetchMiddleWare,
   XtraResponse,
} from "./types";
import { isHttpUrl } from "./url";

export function xtraFetch(fetchFn = globalThis.fetch): XtraFetch<XtraResponse> {
   const baseExecutor: Executor<XtraResponse> = async (ctx, parsers = []) => {
      const signal = ctx.init?.signal;
      try {
         const response = await fromNetwork(
            () => fetchFn(ctx.url, requestOptions(ctx)),
            signal,
         );

         if (!response.ok) {
            const text = await fromNetwork(() => response.text(), signal);
            const body = parseErrorBody(response, text);
            return {
               success: false,
               error: { status: response.status, body },
               body: null,
            };
         }

         for (let i = parsers.length - 1; i >= 0; i--) {
            const result = await parsers[i](response);
            if (result.handled) {
               return {
                  success: true,
                  error: null,
                  body: result.value,
               };
            }
         }

         const text = await fromNetwork(() => response.text(), signal);
         const body = parseBody(response, text);
         return {
            success: true,
            error: null,
            body,
         };
      } catch (e) {
         return {
            success: false,
            error: e instanceof Error ? e : new Error(String(e)),
            body: null,
         };
      }
   };

   return createClient<XtraResponse>(baseExecutor);
}

type SagaArgs<T> = [
   saga: Saga,
   first: XtraFetchMiddleWare<T>,
   ...others: XtraFetchMiddleWare<T>[],
];

function isSaga<T, U>(
   args: SagaArgs<T> | MiddlewareArgs<T, U>,
): args is SagaArgs<T> {
   return "createFetch" in args[0];
}

export function createClient<T>(executor: Executor<T>): XtraFetch<T>;
export function createClient<T, C extends object>(
   executor: Executor<T>,
   client: C,
): XtraFetch<T, C>;
export function createClient<T>(
   executor: Executor<T>,
   client: object = {},
): XtraFetch<T> {
   function extend(...args: SagaArgs<T>): XtraFetch<T>;
   function extend<U = T, C extends object = object>(
      ...args: MiddlewareArgs<T, U, C>
   ): XtraFetch<U, C>;
   function extend<U>(
      ...args: SagaArgs<T> | MiddlewareArgs<T, U>
   ): XtraFetch<T> | XtraFetch<U> {
      if (isSaga(args)) {
         return createClient(wrapSaga(executor, ...args), client);
      }

      const [middleware, ...others] = args;
      const wrapped = wrapMiddleware(executor, middleware);
      const methods = middleware.__createClient?.(createFetch(wrapped));
      let result = createClient(wrapped, { ...client, ...methods });
      for (const other of others) {
         result = result.with(other);
      }
      return result;
   }

   return { fetch: createFetch(executor), client, with: extend };
}

function createFetch<T>(executor: Executor<T>): SagaFetch<T> {
   return (url, { parsers = [], ...options } = {}) => {
      const ctx = buildContext<T>(url, options, executor);
      return executor(ctx, parsers);
   };
}

function wrapSaga<T>(executor: Executor<T>, ...args: SagaArgs<T>): Executor<T> {
   const [saga, first, ...others] = args;
   if (first === undefined) {
      throw new TypeError("A saga requires at least one branch");
   }

   const branch = (middleware: XtraFetchMiddleWare<T>) => {
      if (middleware.__createClient) {
         throw new TypeError("Apply client generators after the saga");
      }
      const wrapped = wrapMiddleware(executor, middleware);
      return createFetch(routeRelative(executor, wrapped));
   };
   const fetch = saga.createFetch([branch(first), ...others.map(branch)]);

   return routeRelative(executor, async (ctx, parsers) =>
      fetch(ctx.url, { ...requestOptions(ctx), parsers }),
   );
}

function routeRelative<T>(
   direct: Executor<T>,
   routed: Executor<T>,
): Executor<T> {
   return (ctx, parsers) => {
      const execute = isHttpUrl(ctx.url) ? direct : routed;
      return execute(ctx, parsers);
   };
}

function requestOptions(ctx: XtraFetchContext<unknown>): RequestInit {
   return {
      ...ctx.init,
      method: ctx.method,
      headers: ctx.headers,
      body: ctx.body,
   };
}

function buildContext<T>(
   url: string,
   { method, headers: inputHeaders, body, ...init }: RequestInit,
   executor: Executor<T>,
): XtraFetchContext<T> {
   const headers: Record<string, string> = {
      accept: "application/json,text/plain",
   };

   if (inputHeaders instanceof Headers) {
      inputHeaders.forEach((value, key) => {
         headers[key] = value;
      });
   } else if (Array.isArray(inputHeaders)) {
      for (const [key, value] of inputHeaders) {
         headers[key] = value;
      }
   } else {
      Object.assign(headers, inputHeaders);
   }

   const ctx: XtraFetchContext<T> = {
      url,
      method: method || "GET",
      headers,
      body: body ?? undefined,
      init,
      next: (parser?: ResponseParser) => executor(ctx, parser ? [parser] : []),
   };

   return ctx;
}

async function fromNetwork<T>(
   operation: () => Promise<T>,
   signal?: AbortSignal | null,
): Promise<T> {
   try {
      return await operation();
   } catch (cause) {
      throw signal?.aborted ? cause : new NetworkError(cause);
   }
}

function parseBody(response: Response, text: string): unknown {
   const contentType = response.headers.get("content-type") || "";
   return contentType.includes("application/json") ? JSON.parse(text) : text;
}

function parseErrorBody(response: Response, text: string): unknown {
   try {
      return parseBody(response, text);
   } catch {
      return text;
   }
}
