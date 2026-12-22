import type { XtraResponse } from "../types";

export type Id = string | number;

export function readResponses(
   response: XtraResponse,
   isBatch: boolean,
): (id: Id) => XtraResponse {
   if (!response.success) {
      return () => response;
   }

   const { body } = response;
   if (hasId(body) && body.id === null && "error" in body) {
      const result = readResult(body);
      return () => result;
   }
   if (isBatch !== Array.isArray(body)) {
      const error = invalidResponse();
      return () => error;
   }

   const replies: unknown[] = Array.isArray(body) ? body : [body];
   const results = new Map<Id, XtraResponse>();
   for (const reply of replies) {
      if (!hasId(reply)) {
         continue;
      }
      const { id } = reply;
      if (typeof id === "string" || typeof id === "number") {
         const result = results.has(id)
            ? invalidResponse("Duplicate JSON-RPC response ID")
            : readResult(reply);
         results.set(id, result);
      }
   }

   if (results.size === 0) {
      const error = invalidResponse();
      return () => error;
   }
   return (id) =>
      results.get(id) ??
      invalidResponse("Missing JSON-RPC response for request ID");
}

function hasId(value: unknown): value is { id: unknown } {
   return typeof value === "object" && value !== null && "id" in value;
}

function invalidResponse(
   message = "Invalid JSON-RPC response",
): XtraResponse<never> {
   return { success: false, body: null, error: new Error(message) };
}

function readResult(reply: object): XtraResponse {
   if (!("jsonrpc" in reply) || reply.jsonrpc !== "2.0") {
      return invalidResponse();
   }
   if ("result" in reply) {
      return "error" in reply
         ? invalidResponse()
         : { success: true, body: reply.result, error: null };
   }
   if (!("error" in reply)) {
      return invalidResponse();
   }
   const { error } = reply;
   if (
      typeof error !== "object" ||
      error === null ||
      !("code" in error) ||
      typeof error.code !== "number" ||
      !Number.isInteger(error.code) ||
      !("message" in error) ||
      typeof error.message !== "string"
   ) {
      return invalidResponse("Invalid JSON-RPC error");
   }
   return {
      success: false,
      body: null,
      error: {
         type: "jsonrpc",
         code: error.code,
         message: error.message,
         ...("data" in error ? { data: error.data } : {}),
      },
   };
}
