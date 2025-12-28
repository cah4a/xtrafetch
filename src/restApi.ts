import type { StandardSchemaV1 } from "@standard-schema/spec";
import type {
   ValidationError,
   XtraFetchContext,
   XtraFetchMiddleWare,
   XtraResponse,
   XtraResponseError,
} from "./types";

/**
 * Endpoint configuration returned by an endpoint function.
 * Optionally includes a schema for response validation and type inference.
 */
export type RestApiEndpointConfig<TOutput = unknown> = {
   path: string;
   method: string;
   body?: unknown;
   schema?: StandardSchemaV1<unknown, TOutput>;
};

/**
 * An endpoint function that takes arguments and returns endpoint configuration.
 */
export type RestApiEndpoint<
   // biome-ignore lint/suspicious/noExplicitAny: RestApiEndpoint needs to accept any arguments
   TArgs extends unknown[] = any[],
   TOutput = unknown,
> = (...args: TArgs) => RestApiEndpointConfig<TOutput>;

/**
 * A definition object mapping endpoint names to endpoint functions.
 */
export type RestApiDefinition = Record<
   string,
   // biome-ignore lint/suspicious/noExplicitAny: RestApiDefinition needs flexible types
   RestApiEndpoint<any[], any>
>;

/**
 * Infers the output type from an endpoint's schema, or unknown if no schema.
 */
type InferEndpointOutput<TEndpoint extends RestApiEndpoint> =
   ReturnType<TEndpoint> extends { schema: StandardSchemaV1<unknown, infer O> }
      ? O
      : unknown;

/**
 * The client type generated from a RestApiDefinition.
 * Each method returns a Promise of XtraResponse with the inferred output type.
 */
type RestApiClient<TDef extends RestApiDefinition> = {
   [K in keyof TDef]: (
      ...args: Parameters<TDef[K]>
   ) => Promise<XtraResponse<InferEndpointOutput<TDef[K]>, XtraResponseError>>;
};

/**
 * Creates a REST API middleware that generates typed client methods.
 *
 * @example
 * ```ts
 * const { client } = xtraFetch()
 *   .with(baseUrl("https://api.example.com"))
 *   .with(restApi({
 *     getUser: (id: number) => ({
 *       path: `/users/${id}`,
 *       method: "GET",
 *       schema: UserSchema, // Optional: validates and types the response
 *     }),
 *   }));
 *
 * const result = await client.getUser(1);
 * ```
 */
export function restApi<TDef extends RestApiDefinition>(
   definition: TDef,
): XtraFetchMiddleWare<XtraResponse, XtraResponse, RestApiClient<TDef>> {
   // The middleware itself is a pass-through - it doesn't transform responses
   const middleware = async (
      ctx: XtraFetchContext<XtraResponse>,
   ): Promise<XtraResponse> => {
      return ctx.next();
   };

   // Attach the client creator to the middleware
   middleware.__createClient = (
      baseFetch: (url: string, options?: RequestInit) => Promise<XtraResponse>,
   ): RestApiClient<TDef> => {
      const client = {} as RestApiClient<TDef>;

      for (const [name, endpoint] of Object.entries(definition)) {
         (client as Record<string, unknown>)[name] = async (
            ...args: unknown[]
         ): Promise<XtraResponse> => {
            const config = endpoint(...args);
            const { path, method, body, schema } = config;
            const options: RequestInit = { method };

            if (body) {
               options.body = JSON.stringify(body);
               options.headers = { "content-type": "application/json" };
            }

            const result = await baseFetch(path, options);

            // If fetch failed, return error as-is
            if (result.error !== null) {
               return result;
            }

            // If schema provided, validate the response body
            if (schema) {
               const validation = await schema["~standard"].validate(
                  result.body,
               );

               if (validation.issues) {
                  const validationError: ValidationError = {
                     type: "validation",
                     issues: validation.issues,
                  };
                  return {
                     error: validationError,
                     body: null,
                  };
               }

               // Return validated & potentially transformed value
               return {
                  error: null,
                  body: validation.value,
               };
            }

            return result;
         };
      }

      return client;
   };

   return middleware;
}
