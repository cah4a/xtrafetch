import { createGenerator, type MethodMap } from "./generator";
import { createCall, type JsonRpcCall } from "./jsonRpc/calls";
import {
   Endpoint,
   type JsonRpcOptions,
   type RequestDefinition,
} from "./jsonRpc/endpoint";
import type { SchemaOutput } from "./response";
import type { ClientGenerator } from "./types";

export { type JsonRpcCall, jsonRpcBatch } from "./jsonRpc/calls";
export type { JsonRpcOptions } from "./jsonRpc/endpoint";

export type JsonRpcDefinition = Record<
   string,
   (...args: never[]) => RequestDefinition
>;

type JsonRpcClient<M> = {
   [K in keyof M]: M[K] extends (...args: infer A) => infer Config
      ? (...args: A) => JsonRpcCall<SchemaOutput<Config>>
      : never;
};

export function jsonRpc<M, K extends keyof M = keyof M>(
   methods: MethodMap<M, K, RequestDefinition>,
   options?: JsonRpcOptions,
): ClientGenerator<JsonRpcClient<M>>;
export function jsonRpc(
   methods: JsonRpcDefinition,
   options: JsonRpcOptions = {},
): ClientGenerator<JsonRpcClient<JsonRpcDefinition>> {
   if (options.autoBatch) {
      const { window, maxSize } = options.autoBatch;
      if (!Number.isFinite(window) || window < 0) {
         throw new RangeError(
            "autoBatch.window must be finite and non-negative",
         );
      }
      if (!Number.isInteger(maxSize) || maxSize < 1) {
         throw new RangeError("autoBatch.maxSize must be a positive integer");
      }
   }

   return createGenerator(methods, (fetch) => {
      const endpoint = new Endpoint(fetch, options);
      return (prepare) => createCall(endpoint, prepare);
   });
}
