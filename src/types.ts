export type MaybePromise<T> = T | Promise<T>;

/**
 * Response parser that can handle specific response types.
 * Returns { handled: true, value } if it can parse the response,
 * or { handled: false } to pass to the next parser in the chain.
 */
export type ResponseParser<T = unknown> = (
   response: Response,
) => Promise<{ handled: true; value: T } | { handled: false }>;

/**
 * Validation error returned when schema validation fails
 */
export type ValidationError = {
   readonly type: "validation";
   readonly issues: ReadonlyArray<{
      readonly message: string;
      readonly path?:
         | ReadonlyArray<PropertyKey | { readonly key: PropertyKey }>
         | undefined;
   }>;
};

export type JsonRpcError = {
   readonly type: "jsonrpc";
   readonly code: number;
   readonly message: string;
   readonly data?: unknown;
};

export type XtraResponseError =
   Error | { status: number; body: unknown } | ValidationError | JsonRpcError;

export type XtraResponse<T = unknown, E = XtraResponseError> =
   | {
        success: true;
        error: null;
        body: T;
     }
   | {
        success: false;
        error: E;
        body: null;
     };

export type XtraFetchContext<T> = {
   url: string;
   method: string;
   headers: Record<string, string>;
   body?: BodyInit;
   readonly init?: Readonly<Omit<RequestInit, "method" | "headers" | "body">>;
   next: (parser?: ResponseParser) => Promise<T>;
};

export type SagaFetch<T> = (
   url: string,
   options?: RequestInit & { parsers?: ResponseParser[] },
) => Promise<T>;

export type Saga = {
   createFetch<T>(
      branches: readonly [SagaFetch<T>, ...SagaFetch<T>[]],
   ): SagaFetch<T>;
};

/**
 * Middleware function type with optional client contribution.
 * TClient allows middleware to contribute methods to the client object.
 */
export type XtraFetchMiddleWare<TIn, TOut = TIn, TClient = undefined> = ((
   ctx: XtraFetchContext<TIn>,
) => MaybePromise<TOut>) & {
   /**
    * Optional method that creates client methods from the fetch function.
    * If present, the returned object will be merged into the client.
    */
   __createClient?: (
      baseFetch: (url: string, options?: RequestInit) => Promise<TOut>,
   ) => TClient;
};

export type MiddlewareArgs<TIn, TOut, TClient = object> = [
   middleware: XtraFetchMiddleWare<TIn, TOut, TClient | undefined>,
   ...others: XtraFetchMiddleWare<TOut, TOut, object | undefined>[],
];

export type XtraFetch<TOut = unknown, Client = object> = {
   fetch: (url: string, options?: RequestInit) => Promise<TOut>;
   client: Client;
   with(
      first: Saga | XtraFetchMiddleWare<TOut>,
      second: XtraFetchMiddleWare<TOut>,
      ...others: XtraFetchMiddleWare<TOut>[]
   ): XtraFetch<TOut, Client>;
   /**
    * Apply middleware to the fetch chain.
    * If middleware has __createClient, its methods are merged into client.
    */
   with<NewOut = TOut, NewClient extends object = object>(
      ...args: MiddlewareArgs<TOut, NewOut, NewClient>
   ): XtraFetch<NewOut, Client & NewClient>;
};
