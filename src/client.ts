import type {
   ResponseParser,
   XtraFetch,
   XtraFetchContext,
   XtraFetchMiddleWare,
   XtraResponse,
} from "./types";

/**
 * No-op emit function used as default when no event listeners are registered.
 */
const noopEmit: XtraFetchContext<unknown>["emit"] = () => {};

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
            // Use getters/setters so emit modifications propagate through the chain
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
               next: (parser?: ResponseParser) => {
                  // Accumulate parsers as we go down the chain
                  const nextParsers = parser ? [...parsers, parser] : parsers;

                  // When middleware calls next(), use the current state of middlewareCtx
                  const innerCtx: XtraFetchContext<T> = {
                     get url() {
                        return middlewareCtx.url;
                     },
                     set url(value: string) {
                        middlewareCtx.url = value;
                     },
                     get method() {
                        return middlewareCtx.method;
                     },
                     set method(value: string) {
                        middlewareCtx.method = value;
                     },
                     get headers() {
                        return middlewareCtx.headers;
                     },
                     set headers(value: Record<string, string>) {
                        middlewareCtx.headers = value;
                     },
                     get body() {
                        return middlewareCtx.body;
                     },
                     set body(value: BodyInit | undefined) {
                        middlewareCtx.body = value;
                     },
                     get emit() {
                        return middlewareCtx.emit;
                     },
                     set emit(value) {
                        middlewareCtx.emit = value;
                     },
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
   emit: XtraFetchContext<T>["emit"] = noopEmit,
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
      emit,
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
