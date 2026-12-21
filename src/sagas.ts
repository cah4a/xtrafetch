import type { Saga } from "./types";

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
   return {
      createFetch(branches) {
         const pool = branches.map((fetch) => ({ fetch, inFlight: 0 }));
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

function leastBusyIndex(pool: readonly { inFlight: number }[], start: number) {
   let best = start;
   for (let offset = 1; offset < pool.length; offset++) {
      if (pool[best].inFlight === 0) {
         break;
      }
      const index = (start + offset) % pool.length;
      if (pool[index].inFlight < pool[best].inFlight) {
         best = index;
      }
   }
   return best;
}
