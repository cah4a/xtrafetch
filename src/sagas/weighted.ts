import type { Saga, SagaFetch } from "../types";

export function weightedPool<T>(
   branches: readonly SagaFetch<T>[],
   weights: readonly number[],
) {
   if (weights.length !== branches.length) {
      throw new RangeError("Supply one weight per saga branch");
   }
   let total = 0;
   for (const weight of weights) {
      if (!Number.isFinite(weight) || weight < 0) {
         throw new RangeError("Weights must be finite and non-negative");
      }
      total += weight;
   }
   if (total === 0 || !Number.isFinite(total)) {
      throw new RangeError("Total weight must be positive and finite");
   }
   return branches.flatMap((fetch, index) => {
      const weight = weights[index];
      if (weight === 0) {
         return [];
      }
      return [{ fetch, weight: Math.max(weight / total, Number.MIN_VALUE) }];
   });
}

export function weightedRandom(weights: readonly number[]): Saga {
   return {
      createFetch(branches) {
         const active = weightedPool(branches, weights);

         return (url, options) => {
            let draw = Math.random();
            for (const branch of active) {
               if (draw < branch.weight) {
                  return branch.fetch(url, options);
               }
               draw -= branch.weight;
            }
            return active[active.length - 1].fetch(url, options);
         };
      },
   };
}

export function weightedRoundRobin(weights: readonly number[]): Saga {
   return {
      createFetch(branches) {
         const active = weightedPool(branches, weights);
         const pool = active.map((branch) => ({ ...branch, current: 0 }));

         return (url, options) => {
            let selected = pool[0];
            for (const branch of pool) {
               branch.current += branch.weight;
               if (branch.current > selected.current) {
                  selected = branch;
               }
            }
            selected.current -= 1;
            return selected.fetch(url, options);
         };
      },
   };
}
