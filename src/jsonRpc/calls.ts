import type { XtraResponse } from "../types";
import type { Endpoint, Job } from "./endpoint";

const operation = Symbol("jsonRpc");

export interface JsonRpcCall<T = unknown> extends PromiseLike<XtraResponse<T>> {
   readonly [operation]: {
      readonly endpoint: Endpoint;
      enqueue(batch: Job[]): void;
   };
}

export function createCall(
   endpoint: Endpoint,
   prepare: Job["prepare"],
): JsonRpcCall {
   let unscheduled: Job | undefined;
   const response = new Promise<XtraResponse>((resolve) => {
      unscheduled = { prepare, resolve };
   });

   const enqueue = (batch: Job[]) => {
      if (unscheduled) {
         batch.push(unscheduled);
         unscheduled = undefined;
      }
   };

   const then: JsonRpcCall["then"] = (onfulfilled, onrejected) => {
      if (unscheduled) {
         const job = unscheduled;
         unscheduled = undefined;
         endpoint.submit(job);
      }

      return response.then(onfulfilled, onrejected);
   };

   return { [operation]: { endpoint, enqueue }, then };
}

export async function jsonRpcBatch<const Calls extends readonly JsonRpcCall[]>(
   calls: Calls,
) {
   const endpoint = calls[0]?.[operation].endpoint;

   if (calls.some((call) => call[operation].endpoint !== endpoint)) {
      throw new TypeError(
         "A JSON-RPC batch must use the same jsonRpc() registration",
      );
   }

   const batch: Job[] = [];
   for (const call of calls) {
      call[operation].enqueue(batch);
   }

   if (endpoint && batch.length > 0) {
      endpoint.send(batch);
   }

   return Promise.all(calls);
}
