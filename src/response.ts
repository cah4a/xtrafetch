import type { StandardSchemaV1 } from "@standard-schema/spec";
import type { XtraResponse } from "./types";

export class NetworkError extends Error {
   readonly name = "NetworkError";

   constructor(readonly cause: unknown) {
      super(cause instanceof Error ? cause.message : String(cause));
   }
}

export type SchemaOutput<Config> = Config extends {
   schema: StandardSchemaV1<unknown, infer Output>;
}
   ? Output
   : unknown;

export async function validateResponse(
   response: XtraResponse,
   schema?: StandardSchemaV1,
): Promise<XtraResponse> {
   if (!response.success || !schema) {
      return response;
   }
   const result = await schema["~standard"].validate(response.body);
   if (result.issues) {
      return {
         success: false,
         error: { type: "validation", issues: result.issues },
         body: null,
      };
   }
   return { success: true, error: null, body: result.value };
}

export function responseError(result: unknown): object | undefined {
   if (typeof result !== "object" || result === null || !("error" in result)) {
      return undefined;
   }
   const { error } = result;
   return typeof error === "object" && error !== null ? error : undefined;
}

export function isRetryable(result: unknown): boolean {
   const error = responseError(result);

   if (error === undefined) {
      return false;
   }

   if (!("status" in error)) {
      return error instanceof NetworkError;
   }

   const { status } = error;

   return typeof status === "number" && (status >= 500 || status === 429);
}
