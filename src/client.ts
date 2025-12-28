import type {
   XtraFetch,
   XtraFetchContext,
   XtraFetchMiddleWare,
   XtraResponse,
} from "./types";

type Fetch = typeof fetch;

export function xtraFetch(fetchFn?: Fetch): XtraFetch<XtraResponse> {
   const baseFetch = fetchFn || globalThis.fetch;

   // Base executor that performs the actual fetch and parses response
   const baseExecutor = async (
      ctx: XtraFetchContext<XtraResponse>,
   ): Promise<XtraResponse> => {
      try {
         const response = await baseFetch(ctx.url, {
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

         const body = await parseResponseBody(response);
         return {
            error: null,
            body,
         };
      } catch (e) {
         return {
            error: e as Error,
            body: null,
         };
      }
   };

   return createClient<XtraResponse>(baseExecutor);
}

type RestApiMiddleware<T, TDef> = XtraFetchMiddleWare<T> & {
   __restApiDefinition?: TDef;
   __createClient?: (
      baseFetch: (url: string, options?: RequestInit) => Promise<T>,
   ) => unknown;
};

export function createClient<T, C = object>(
   executor: (ctx: XtraFetchContext<T>) => Promise<T>,
   clientObj: C = {} as C,
): XtraFetch<T, C> {
   const fetchFn = (url: string, options?: RequestInit) => {
      const ctx = buildContext<T>(url, options, executor);
      return executor(ctx);
   };

   return {
      fetch: fetchFn,
      client: clientObj,
      with<NewOut = T, NewClient = Client>(
         middleware: XtraFetchMiddleWare<T, NewOut>,
         ...applyMiddleware: XtraFetchMiddleWare<NewOut>[]
      ): XtraFetch<NewOut, NewClient> {
         const wrappedExecutor = async (
            ctx: XtraFetchContext<NewOut>,
         ): Promise<NewOut> => {
            // Create context for the middleware with next pointing to the underlying executor
            const middlewareCtx: XtraFetchContext<T> = {
               url: ctx.url,
               method: ctx.method,
               headers: ctx.headers,
               body: ctx.body,
               next: () => {
                  // When middleware calls next(), use the current state of middlewareCtx
                  const innerCtx: XtraFetchContext<T> = {
                     url: middlewareCtx.url,
                     method: middlewareCtx.method,
                     headers: middlewareCtx.headers,
                     body: middlewareCtx.body,
                     next: () => {
                        throw new Error(
                           "Cannot call next() from base executor",
                        );
                     },
                  };
                  return executor(innerCtx);
               },
            };

            return middleware(middlewareCtx);
         };

         // Check if this is a restApi middleware
         const restApiMiddleware = middleware as RestApiMiddleware<T, unknown>;
         let newClientObj = clientObj as unknown as NewClient;

         if (restApiMiddleware.__createClient) {
            newClientObj = restApiMiddleware.__createClient(
               fetchFn as unknown as (
                  url: string,
                  options?: RequestInit,
               ) => Promise<T>,
            ) as NewClient;
         }

         let client = createClient<NewOut, NewClient>(
            wrappedExecutor,
            newClientObj,
         );

         for (const mw of applyMiddleware) {
            client = client.with(mw) as XtraFetch<NewOut, NewClient>;
         }

         return client;
      },
   };
}

type Client = object;

function buildContext<T>(
   url: string,
   options: RequestInit | undefined,
   executor: (ctx: XtraFetchContext<T>) => Promise<T>,
): XtraFetchContext<T> {
   const method = options?.method || "GET";
   const headers: Record<string, string> = {};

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
      next: () => executor(ctx),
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
