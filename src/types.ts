import type { StandardSchemaV1 } from "@standard-schema/spec";

export type Json =
   string | number | boolean | null | Json[] | { [key: string]: Json };

export type MaybePromise<T> = T | Promise<T>;

/**
 * Response parser that can handle specific response types.
 * Returns { handled: true, value } if it can parse the response,
 * or { handled: false } to pass to the next parser in the chain.
 */
export type ResponseParser = (
   response: Response,
) => Promise<{ handled: true; value: Json } | { handled: false }>;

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
   Error | { status: number; body: Json } | ValidationError | JsonRpcError;

export type XtraResponse<T = unknown, E = XtraResponseError> =
   | {
        success: true;
        error: null;
        body: T;
        response?: Response;
     }
   | {
        success: false;
        error: E;
        body: null;
        response?: Response;
     };

export type XtraFetchContext<T> = {
   url: string;
   method: string;
   headers: Record<string, string>;
   body?: BodyInit;
   readonly init?: Readonly<Omit<RequestInit, "method" | "headers" | "body">>;
   next: (parser?: ResponseParser) => Promise<T>;
};

export type BaseFetch<T> = (url: string, options?: RequestInit) => Promise<T>;

export type SagaFetch<T> = (
   url: string,
   options?: RequestInit & { parsers?: ResponseParser[] },
) => Promise<T>;

export type Saga = {
   createFetch<T>(
      branches: readonly [SagaFetch<T>, ...SagaFetch<T>[]],
   ): SagaFetch<T>;
};

export type XtraFetchMiddleWare<TIn, TOut = TIn> = (
   ctx: XtraFetchContext<TIn>,
) => MaybePromise<TOut>;

export type ClientGenerator<Client> = {
   <T extends XtraResponse>(ctx: XtraFetchContext<T>): Promise<T>;
   __createClient: (baseFetch: BaseFetch<XtraResponse>) => Client;
};

export type NoClient = { __createClient?: undefined };

type PassThrough<TOut> = NoClient &
   (<T extends TOut>(ctx: XtraFetchContext<T>) => MaybePromise<T>);

type BranchMiddleware<T> = XtraFetchMiddleWare<T> & NoClient;

export type MiddlewareArgs<TIn, TOut> = [
   middleware: XtraFetchMiddleWare<TIn, TOut>,
   ...others: XtraFetchMiddleWare<TOut>[],
];

export type XtraFetch<
   TOut extends XtraResponse = XtraResponse,
   Client = object,
> = {
   fetch: {
      <Schema extends StandardSchemaV1>(
         url: string,
         options: RequestInit & { schema: Schema },
      ): Promise<XtraResponse<StandardSchemaV1.InferOutput<Schema>>>;
      (
         url: string,
         options?: RequestInit & { schema?: undefined },
      ): Promise<TOut>;
   };
   client: Client;
   with(middleware: PassThrough<TOut>): XtraFetch<TOut, Client>;
   with<NewClient extends object>(
      generator: ClientGenerator<NewClient>,
   ): XtraFetch<TOut, Client & NewClient>;
   with(
      first: Saga | BranchMiddleware<TOut>,
      second: BranchMiddleware<TOut>,
      ...others: BranchMiddleware<TOut>[]
   ): XtraFetch<TOut, Client>;
   with<NewOut extends XtraResponse = TOut>(
      ...args: MiddlewareArgs<TOut, NewOut>
   ): XtraFetch<NewOut, Client>;
};
