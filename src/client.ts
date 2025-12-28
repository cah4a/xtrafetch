import type {
   ResponseParser,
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
      parsers: ResponseParser[] = [],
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
            error: e as Error,
            body: null,
         };
      }
   };

   return createClient<XtraResponse>(baseExecutor);
}

export function createClient<T, C = object>(
   executor: (
      ctx: XtraFetchContext<T>,
      parsers?: ResponseParser[],
   ) => Promise<T>,
   clientObj: C = {} as C,
): XtraFetch<T, C> {
   const fetchFn = (url: string, options?: RequestInit) => {
      const ctx = buildContext<T>(url, options, executor);
      return executor(ctx, []);
   };

   return {
      fetch: fetchFn,
      client: clientObj,
      with<NewOut = T, NewClient = object>(
         middleware: XtraFetchMiddleWare<T, NewOut, NewClient>,
         ...applyMiddleware: XtraFetchMiddleWare<NewOut>[]
      ): XtraFetch<NewOut, C & NewClient> {
         const wrappedExecutor = async (
            ctx: XtraFetchContext<NewOut>,
            parsers: ResponseParser[] = [],
         ): Promise<NewOut> => {
            // Create context for the middleware with next pointing to the underlying executor
            const middlewareCtx: XtraFetchContext<T> = {
               url: ctx.url,
               method: ctx.method,
               headers: ctx.headers,
               body: ctx.body,
               next: (parser?: ResponseParser) => {
                  // Accumulate parsers as we go down the chain
                  const nextParsers = parser ? [...parsers, parser] : parsers;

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
                  return executor(innerCtx, nextParsers);
               },
            };

            return middleware(middlewareCtx);
         };

         // Build the new fetch function for this middleware chain
         const newFetchFn = (url: string, options?: RequestInit) => {
            const ctx = buildContext<NewOut>(url, options, wrappedExecutor);
            return wrappedExecutor(ctx, []);
         };

         // If middleware has __createClient, call it to get client methods
         // Otherwise, use empty object (NewClient defaults to object)
         const newClientMethods =
            middleware.__createClient?.(newFetchFn) ?? ({} as NewClient);

         // Merge existing client with new client methods
         const mergedClient = { ...clientObj, ...newClientMethods } as C &
            NewClient;

         let client = createClient<NewOut, C & NewClient>(
            wrappedExecutor,
            mergedClient,
         );

         for (const mw of applyMiddleware) {
            client = client.with(mw);
         }

         return client;
      },
   };
}

function buildContext<T>(
   url: string,
   options: RequestInit | undefined,
   executor: (
      ctx: XtraFetchContext<T>,
      parsers?: ResponseParser[],
   ) => Promise<T>,
): XtraFetchContext<T> {
   const method = options?.method || "GET";
   const headers: Record<string, string> = {
      "accept": "application/json,text/plain",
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
