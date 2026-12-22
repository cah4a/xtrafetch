import type { StandardSchemaV1 } from "@standard-schema/spec";
import {
   type ClientGenerator,
   createGenerator,
   type MethodMap,
} from "./generator";
import { type SchemaOutput, validateResponse } from "./response";
import type { XtraResponse } from "./types";
import { joinBaseUrl } from "./url";

export type RestApiOptions = {
   path?: string;
};

export type RestApiEndpointConfig<TOutput = unknown> = {
   path: string;
   method: string;
   body?: unknown;
   schema?: StandardSchemaV1<unknown, TOutput>;
};

export type RestApiEndpoint<
   TArgs extends unknown[] = never[],
   TOutput = unknown,
> = (...args: TArgs) => RestApiEndpointConfig<TOutput>;

export type RestApiDefinition = Record<string, RestApiEndpoint>;

type RestApiClient<M> = {
   [K in keyof M]: M[K] extends (...args: infer A) => infer Config
      ? (...args: A) => Promise<XtraResponse<SchemaOutput<Config>>>
      : never;
};

export function restApi<M, K extends keyof M = keyof M>(
   methods: MethodMap<M, K, RestApiEndpointConfig>,
   options?: RestApiOptions,
): ClientGenerator<RestApiClient<M>>;
export function restApi(
   methods: RestApiDefinition,
   { path: prefix = "" }: RestApiOptions = {},
): ClientGenerator<RestApiClient<RestApiDefinition>> {
   return createGenerator(methods, (fetch) => async (prepare) => {
      const { path, method, body, schema } = prepare();
      const options: RequestInit = { method };
      if (body) {
         options.body = JSON.stringify(body);
         options.headers = { "content-type": "application/json" };
      }

      const response = await fetch(joinBaseUrl(prefix, path), options);
      return validateResponse(response, schema);
   });
}
