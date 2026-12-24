import type { StandardSchemaV1 } from "@standard-schema/spec";
import { hasClientMethods } from "./generator";
import { type Executor, wrapMiddleware } from "./middleware";
import { NetworkError, validateResponse } from "./response";
import type {
   ClientGenerator,
   Json,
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

export function xtraFetch(
   fetchFn = globalThis.fetch,
): XtraFetch<XtraResponse<Json>> {
   const baseExecutor: Executor<XtraResponse<Json>> = async (
      ctx,
      parsers = [],
   ) => {
      const signal = ctx.init?.signal;
      let response: Response | undefined;
      try {
         response = await fromNetwork(
            () => fetchFn(ctx.url, requestOptions(ctx)),
            signal,
         );

         if (!response.ok) {
            const text = await readText(response, signal);
            const body = parseErrorBody(response, text);
            return {
               success: false,
               error: { status: response.status, body },
               body: null,
               response,
            };
         }

         for (let i = parsers.length - 1; i >= 0; i--) {
            const result = await parsers[i](response);
            if (result.handled) {
               return {
                  success: true,
                  error: null,
                  body: result.value,
                  response,
               };
            }
         }

         const text = await readText(response, signal);
         const body = parseBody(response, text);
         return {
            success: true,
            error: null,
            body,
            response,
         };
      } catch (e) {
         return {
            success: false,
            error: e instanceof Error ? e : new Error(String(e)),
            body: null,
            response,
         };
      }
   };

   return createClient(baseExecutor);
}

type SagaArgs<T> = [
   saga: Saga,
   first: XtraFetchMiddleWare<T>,
   ...others: XtraFetchMiddleWare<T>[],
];

type ExtendArgs<T, U> =
   SagaArgs<T> | MiddlewareArgs<T, U> | [generator: ClientGenerator<object>];

function isSaga<T, U>(args: ExtendArgs<T, U>): args is SagaArgs<T> {
   return "createFetch" in args[0];
}

function isGenerator<T, U>(
   args: ExtendArgs<T, U>,
): args is [ClientGenerator<object>] {
   return hasClientMethods(args[0]);
}

export function createClient<T extends XtraResponse>(
   executor: Executor<T>,
): XtraFetch<T>;
export function createClient<T extends XtraResponse, C extends object>(
   executor: Executor<T>,
   client: C,
): XtraFetch<T, C>;
export function createClient<T extends XtraResponse>(
   executor: Executor<T>,
   client: object = {},
): XtraFetch<T> {
   function extend<C extends object>(
      generator: ClientGenerator<C>,
   ): XtraFetch<T, C>;
   function extend(...args: SagaArgs<T>): XtraFetch<T>;
   function extend<U extends XtraResponse = T>(
      ...args: MiddlewareArgs<T, U>
   ): XtraFetch<U>;
   function extend<U extends XtraResponse>(
      ...args: ExtendArgs<T, U>
   ): XtraFetch<T> | XtraFetch<U> {
      if (isSaga(args)) {
         return createClient(wrapSaga(executor, ...args), client);
      }

      if (isGenerator(args)) {
         const [generator] = args;
         const wrapped = wrapMiddleware<T, T>(executor, generator);
         const methods = generator.__createClient(createFetch(wrapped));
         return createClient(wrapped, { ...client, ...methods });
      }

      const [middleware, ...others] = args;
      let extended = createClient(wrapMiddleware(executor, middleware), client);
      for (const other of others) {
         extended = extended.with(other);
      }
      return extended;
   }

   return { fetch: createPublicFetch(executor), client, with: extend };
}

function createPublicFetch<T extends XtraResponse>(
   executor: Executor<T>,
): XtraFetch<T>["fetch"] {
   const send = createFetch(executor);

   function fetch<S extends StandardSchemaV1>(
      url: string,
      options: RequestInit & { schema: S },
   ): Promise<XtraResponse<StandardSchemaV1.InferOutput<S>>>;
   function fetch(
      url: string,
      options?: RequestInit & { schema?: undefined },
   ): Promise<T>;
   async function fetch(
      url: string,
      { schema, ...options }: RequestInit & { schema?: StandardSchemaV1 } = {},
   ): Promise<XtraResponse> {
      return validateResponse(await send(url, options), schema);
   }

   return fetch;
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
      if (hasClientMethods(middleware)) {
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

function readText(response: Response, signal?: AbortSignal | null) {
   return fromNetwork(() => response.text(), signal);
}

function parseBody(response: Response, text: string): Json {
   const contentType = response.headers.get("content-type") || "";
   if (!contentType.includes("application/json")) {
      return text;
   }
   return text === "" ? null : JSON.parse(text);
}

function parseErrorBody(response: Response, text: string): Json {
   try {
      return parseBody(response, text);
   } catch {
      return text;
   }
}
