import { method } from "./matchers";
import { isRetryable } from "./response";
import type { Json, XtraFetchMiddleWare, XtraResponse } from "./types";

export type RetryDelay = number | ((attempt: number) => number);

export type RetryOptions = {
   methods?: readonly string[];
   maxRetries?: number;
   delay?: RetryDelay;
   shouldRetry?: (result: unknown) => boolean;
};

export function retry<T = XtraResponse<Json>>({
   methods = ["GET", "HEAD"],
   maxRetries = 3,
   delay = exponential(),
   shouldRetry = isRetryable,
}: RetryOptions = {}): XtraFetchMiddleWare<T> {
   const isRepeatable = method(...methods);

   return async (ctx) => {
      if (!isRepeatable(ctx)) {
         return ctx.next();
      }

      const signal = ctx.init?.signal;

      for (let attempt = 1; attempt <= maxRetries; attempt++) {
         const result = await ctx.next();
         if (signal?.aborted || !shouldRetry(result)) {
            return result;
         }

         await sleep(delayFor(delay, attempt), signal);
         if (signal?.aborted) {
            return result;
         }
      }

      return ctx.next();
   };
}

export function exponential({ initial = 50, max = 30_000 } = {}) {
   return (attempt: number) => Math.min(initial * 2 ** (attempt - 1), max);
}

export function jitter(delay: RetryDelay) {
   return (attempt: number) => Math.random() * delayFor(delay, attempt);
}

function delayFor(delay: RetryDelay, attempt: number): number {
   return typeof delay === "number" ? delay : delay(attempt);
}

function sleep(ms: number, signal?: AbortSignal | null): Promise<void> {
   return new Promise((resolve) => {
      if (signal?.aborted) {
         resolve();
         return;
      }

      const timer = setTimeout(finish, ms);
      signal?.addEventListener("abort", finish, { once: true });

      function finish() {
         clearTimeout(timer);
         signal?.removeEventListener("abort", finish);
         resolve();
      }
   });
}
