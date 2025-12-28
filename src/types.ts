export type MaybePromise<T> = T | Promise<T>;

export type XtraResponseError = Error | { status: number; body: unknown };

export type XtraResponse<T = unknown, E = XtraResponseError> =
   | {
        error: null;
        body: T;
     }
   | {
        error: E;
        body: null;
     };

export type XtraFetchContext<T> = {
   url: string;
   method: string;
   headers: Record<string, string>;
   body?: BodyInit;
   next: () => Promise<T>;
};

export type XtraFetchMiddleWare<TIn, TOut = TIn> = (
   ctx: XtraFetchContext<TIn>,
) => MaybePromise<TOut>;

export type XtraFetch<TOut = unknown, Client = object> = {
   fetch: (url: string, options?: RequestInit) => Promise<TOut>;
   client: Client;
   with<NewOut = TOut, NewClient = Client>(
      middleware: XtraFetchMiddleWare<TOut, NewOut>,
      ...applyMiddleware: XtraFetchMiddleWare<NewOut>[]
   ): XtraFetch<NewOut, NewClient>;
};
