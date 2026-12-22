import { weightedPool } from "./sagas/weighted";
import type { Saga } from "./types";

export { fastest, healthiest } from "./sagas/adaptive";
export { failover, race } from "./sagas/failover";
export { weightedRandom, weightedRoundRobin } from "./sagas/weighted";

export function random(): Saga {
   return {
      createFetch(branches) {
         return (url, options) => {
            const index = Math.floor(Math.random() * branches.length);
            return branches[index](url, options);
         };
      },
   };
}

export function sticky(
   key: (url: string, options: RequestInit) => string = (url) => url,
): Saga {
   return {
      createFetch(branches) {
         return (url, options = {}) => {
            const index = hashKey(key(url, options)) % branches.length;
            return branches[index](url, options);
         };
      },
   };
}

function hashKey(key: string): number {
   let hash = 0;
   for (let i = 0; i < key.length; i++) {
      hash = (Math.imul(hash, 31) + key.charCodeAt(i)) >>> 0;
   }
   return hash;
}

export function roundRobin(): Saga {
   return {
      createFetch(branches) {
         let cursor = 0;

         return (url, options) => {
            const fetch = branches[cursor];
            cursor = (cursor + 1) % branches.length;
            return fetch(url, options);
         };
      },
   };
}

export function leastBusy(): Saga {
   return balanceLoad();
}

export function weightedLeastBusy(weights: readonly number[]): Saga {
   return balanceLoad(weights);
}

function balanceLoad(weights?: readonly number[]): Saga {
   return {
      createFetch(branches) {
         const active = weights
            ? weightedPool(branches, weights)
            : branches.map((fetch) => ({ fetch, weight: 1 }));

         const pool = active.map((branch) => ({ ...branch, inFlight: 0 }));
         let cursor = 0;

         return async (url, options) => {
            const selected = leastBusyIndex(pool, cursor);
            cursor = (selected + 1) % pool.length;

            const branch = pool[selected];
            branch.inFlight++;

            try {
               return await branch.fetch(url, options);
            } finally {
               branch.inFlight--;
            }
         };
      },
   };
}

function leastBusyIndex(
   pool: readonly { inFlight: number; weight: number }[],
   start: number,
) {
   let best = start;
   let load = pool[start].inFlight / pool[start].weight;

   for (let offset = 1; offset < pool.length; offset++) {
      if (load === 0) {
         break;
      }

      const index = (start + offset) % pool.length;
      const candidate = pool[index].inFlight / pool[index].weight;

      if (candidate < load) {
         best = index;
         load = candidate;
      }
   }

   return best;
}
