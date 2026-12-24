import type { StandardSchemaV1 } from "@standard-schema/spec";
import { validateResponse } from "../response";
import type { BaseFetch, XtraResponse } from "../types";
import { type Id, readResponses } from "./replies";

export type JsonRpcOptions = {
   path?: string;
   id?: () => Id;
   autoBatch?: { window: number; maxSize: number };
};

export type RequestDefinition = {
   method: string;
   params?: readonly unknown[] | Record<string, unknown>;
   schema?: StandardSchemaV1;
};

export type Job = {
   prepare: () => RequestDefinition;
   resolve: (response: XtraResponse | Promise<XtraResponse>) => void;
};

export class Endpoint {
   private lastId = 0;
   private queue: Job[] = [];
   private timer?: ReturnType<typeof setTimeout>;

   constructor(
      private readonly fetch: BaseFetch<XtraResponse>,
      private readonly options: JsonRpcOptions,
   ) {}

   submit(job: Job) {
      const { autoBatch } = this.options;
      if (!autoBatch) {
         this.send(job);
         return;
      }

      const batch = this.queue;
      batch.push(job);
      if (batch.length >= autoBatch.maxSize) {
         this.flush(batch);
         return;
      }
      if (batch.length > 1) {
         return;
      }

      if (autoBatch.window === 0) {
         queueMicrotask(() => this.flush(batch));
      } else {
         this.timer = setTimeout(() => this.flush(batch), autoBatch.window);
      }
   }

   private flush(batch: Job[]) {
      if (batch !== this.queue) {
         return;
      }

      clearTimeout(this.timer);
      this.timer = undefined;
      this.queue = [];
      this.send(batch);
   }

   send(input: Job | Job[]) {
      const isBatch = Array.isArray(input);
      const jobs = isBatch ? input : [input];
      this.dispatch(jobs, isBatch).catch((reason: unknown) => {
         const result = failure(reason);
         for (const job of jobs) {
            job.resolve(result);
         }
      });
   }

   private nextId(): Id {
      const { id: createId } = this.options;
      const id = createId ? createId() : ++this.lastId;
      if (typeof id !== "string" && !Number.isFinite(id)) {
         throw new TypeError("JSON-RPC IDs must be strings or finite numbers");
      }
      return id;
   }

   private prepareRequests(jobs: Job[]) {
      const requests = [];
      for (const { prepare, resolve } of jobs) {
         try {
            const { method, params, schema } = prepare();
            const id = this.nextId();
            const payload = JSON.stringify({
               jsonrpc: "2.0",
               method,
               params,
               id,
            });
            requests.push({ id, payload, schema, resolve });
         } catch (reason) {
            resolve(failure(reason));
         }
      }

      const uniqueIds = new Set(requests.map(({ id }) => id));
      if (uniqueIds.size !== requests.length) {
         throw new Error("Duplicate JSON-RPC request ID");
      }
      return requests;
   }

   private async dispatch(jobs: Job[], isBatch: boolean) {
      const requests = this.prepareRequests(jobs);
      if (requests.length === 0) {
         return;
      }

      const payloads = requests.map(({ payload }) => payload);
      const httpResult = await this.fetch(this.options.path ?? "", {
         method: "POST",
         headers: { "content-type": "application/json" },
         body: isBatch ? `[${payloads.join(",")}]` : payloads[0],
      });

      const resultFor = readResponses(httpResult, isBatch);
      for (const { id, schema, resolve } of requests) {
         const result = { ...resultFor(id), response: httpResult.response };
         resolve(validateResponse(result, schema).catch(failure));
      }
   }
}

function failure(reason: unknown): XtraResponse<never> {
   const error = reason instanceof Error ? reason : new Error(String(reason));
   return { success: false, body: null, error };
}
