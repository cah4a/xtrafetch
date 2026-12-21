import { type Executor, wrapMiddleware } from "./middleware";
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

export function xtraFetch(fetchFn = globalThis.fetch): XtraFetch<XtraResponse> {
   // Base executor that performs the actual fetch and parses response
   const baseExecutor = async (
      ctx: XtraFetchContext<XtraResponse>,
      parsers: ResponseParser[] = [],
   ): Promise<XtraResponse> => {
      try {
         const response = await fetchFn(ctx.url, {
            method: ctx.method,
            headers: ctx.headers,
            body: ctx.body,
         });

         if (!response.ok) {
            const body = await parseResponseBody(response);
            return {
               error: { status: response.status, body },
               body: null,
            };
         }

         // Try custom parsers in reverse order (last added first)
         for (let i = parsers.length - 1; i >= 0; i--) {
            const result = await parsers[i](response);
            if (result.handled) {
               return {
                  error: null,
                  body: result.value,
               };
            }
         }

         // Fall back to default parsing
         const body = await parseResponseBody(response);
         return {
            error: null,
            body,
         };
      } catch (e) {
         return {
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
   return (url, options) => {
      const ctx = buildContext<T>(url, options, executor);
      return executor(ctx, options?.parsers ?? []);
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
      return createFetch(wrapMiddleware(executor, middleware));
   };
   const fetch = saga.createFetch([branch(first), ...others.map(branch)]);

   return (ctx, parsers) => {
      if (/^https?:/i.test(ctx.url)) {
         return executor(ctx, parsers);
      }
      return fetch(ctx.url, {
         method: ctx.method,
         headers: ctx.headers,
         body: ctx.body,
         parsers,
      });
   };
}

function buildContext<T>(
   url: string,
   options: RequestInit | undefined,
   executor: Executor<T>,
): XtraFetchContext<T> {
   const method = options?.method || "GET";
   const headers: Record<string, string> = {
      accept: "application/json,text/plain",
   };

   if (options?.headers) {
      const h = options.headers;
      if (h instanceof Headers) {
         h.forEach((value, key) => {
            headers[key] = value;
         });
      } else if (Array.isArray(h)) {
         for (const [key, value] of h) {
            headers[key] = value;
         }
      } else {
         Object.assign(headers, h);
      }
   }

   const ctx: XtraFetchContext<T> = {
      url,
      method,
      headers,
      body: options?.body ?? undefined,
      next: (parser?: ResponseParser) => executor(ctx, parser ? [parser] : []),
   };

   return ctx;
}

async function parseResponseBody(response: Response): Promise<unknown> {
   const contentType = response.headers.get("content-type") || "";

   if (contentType.includes("application/json")) {
      return response.json();
   }

   return response.text();
}
