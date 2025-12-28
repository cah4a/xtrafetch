import type { XtraFetchContext, XtraFetchMiddleWare } from "./types";

// biome-ignore lint/suspicious/noExplicitAny: RestApiEndpoint needs to accept any arguments
export type RestApiEndpoint<TArgs extends unknown[] = any[]> = (
   ...args: TArgs
) => {
   path: string;
   method: string;
   body?: unknown;
};

export type RestApiDefinition = Record<string, RestApiEndpoint>;

type RestApiClient<TDef extends RestApiDefinition, TOut> = {
   [K in keyof TDef]: (...args: Parameters<TDef[K]>) => Promise<TOut>;
};

// restApi is a special middleware that creates a client object
// It needs to be handled differently because it modifies the client property
export function restApi<T, TDef extends RestApiDefinition>(
   definition: TDef,
): XtraFetchMiddleWare<T> & {
   __restApiDefinition: TDef;
   __createClient: (
      baseFetch: (url: string, options?: RequestInit) => Promise<T>,
   ) => RestApiClient<TDef, T>;
} {
   const middleware = async (ctx: XtraFetchContext<T>): Promise<T> => {
      return ctx.next();
   };

   // Attach the definition and client creator to the middleware
   (middleware as ReturnType<typeof restApi<T, TDef>>).__restApiDefinition =
      definition;
   (middleware as ReturnType<typeof restApi<T, TDef>>).__createClient = (
      baseFetch: (url: string, options?: RequestInit) => Promise<T>,
   ) => {
      const client = {} as RestApiClient<TDef, T>;

      for (const [name, endpoint] of Object.entries(definition)) {
         (client as Record<string, unknown>)[name] = async (
            ...args: unknown[]
         ): Promise<T> => {
            const { path, method, body } = endpoint(...args);
            const options: RequestInit = { method };

            if (body) {
               options.body = JSON.stringify(body);
               options.headers = { "content-type": "application/json" };
            }

            return baseFetch(path, options);
         };
      }

      return client;
   };

   return middleware as ReturnType<typeof restApi<T, TDef>>;
}
