import { isRetryable } from "../response";
import type { Saga } from "../types";

type Observation = {
   retryAt: number;
   lastRequestId: number;
   pending: number;
   latencyMs: number;
   resampleAt: number;
};

export function healthiest({ cooldownMs = 30_000 } = {}): Saga {
   return adaptive(cooldownMs);
}

export function fastest({
   cooldownMs = 30_000,
   sampleIntervalMs = 30_000,
} = {}): Saga {
   if (!Number.isFinite(sampleIntervalMs) || sampleIntervalMs <= 0) {
      throw new RangeError("sampleIntervalMs must be positive and finite");
   }
   return adaptive(cooldownMs, sampleIntervalMs);
}

function adaptive(cooldownMs: number, sampleIntervalMs?: number): Saga {
   if (!Number.isFinite(cooldownMs) || cooldownMs < 0) {
      throw new RangeError("cooldownMs must be finite and non-negative");
   }

   return {
      createFetch(branches) {
         const pool = branches.map((fetch) => ({
            fetch,
            retryAt: 0,
            lastRequestId: 0,
            pending: 0,
            latencyMs: Infinity,
            resampleAt: 0,
         }));
         let cursor = 0;
         let sequence = 0;

         return async (url, options) => {
            const start = performance.now();
            const selected = nextAvailable(
               pool,
               cursor,
               start,
               sampleIntervalMs !== undefined,
            );
            cursor = (selected + 1) % pool.length;
            const branch = pool[selected];
            const requestId = ++sequence;

            branch.pending++;
            let failed = true;
            try {
               const result = await branch.fetch(url, options);
               failed = isRetryable(result);
               return result;
            } finally {
               branch.pending--;
               if (
                  !options?.signal?.aborted &&
                  requestId > branch.lastRequestId
               ) {
                  branch.lastRequestId = requestId;
                  const end = performance.now();
                  branch.retryAt = failed ? end + cooldownMs : 0;
                  if (!failed && sampleIntervalMs !== undefined) {
                     recordLatency(branch, start, end, sampleIntervalMs);
                  }
               }
            }
         };
      },
   };
}

function recordLatency(
   branch: Observation,
   start: number,
   end: number,
   sampleIntervalMs: number,
) {
   const elapsed = end - start;
   branch.latencyMs =
      branch.resampleAt <= start
         ? elapsed
         : (3 * branch.latencyMs + elapsed) / 4;
   branch.resampleAt = end + sampleIntervalMs;
}

function nextAvailable(
   pool: readonly Observation[],
   start: number,
   now: number,
   preferFastest: boolean,
) {
   let earliest = start;
   let best: number | undefined;
   let pending: number | undefined;
   for (let offset = 0; offset < pool.length; offset++) {
      const index = (start + offset) % pool.length;
      const branch = pool[index];
      if (branch.retryAt > now) {
         if (branch.retryAt < pool[earliest].retryAt) {
            earliest = index;
         }
         continue;
      }
      if (!preferFastest) {
         return index;
      }
      if (branch.resampleAt <= now) {
         if (branch.pending === 0) {
            return index;
         }
         pending ??= index;
         continue;
      }
      if (best === undefined || branch.latencyMs < pool[best].latencyMs) {
         best = index;
      }
   }
   return best ?? pending ?? earliest;
}
