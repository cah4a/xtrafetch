/**
 * Universal stats collector - a generic abstraction for time-series metrics.
 *
 * Collectors receive numeric samples via `record()` and compute an aggregate via `get()`.
 * They are completely agnostic to what the numbers represent:
 * - Error rate: record 0 for success, 1 for error → get() returns 0.0-1.0
 * - Latency: record duration in ms → get() returns average latency
 * - Throughput: record 1 per request → get() returns requests per window
 */

/**
 * A collector that receives numeric samples and computes an aggregate.
 * Completely agnostic to what the numbers represent.
 */
export interface Collector {
   /**
    * Record a new sample value.
    * @param value - Any numeric value (e.g., 0/1 for events, ms for duration)
    */
   record(value: number): void;

   /**
    * Get the current aggregated value.
    * Returns 0 if no samples have been recorded.
    */
   get(): number;
}

/**
 * Create an EWMA (Exponentially Weighted Moving Average) collector.
 * Recent values are weighted more heavily than older ones.
 *
 * The half-life determines how quickly old values decay:
 * - After 1 half-life, old values contribute ~50% to the average
 * - After 2 half-lives, ~25%
 * - After 3 half-lives, ~12.5%
 *
 * @param halfLifeMs - Time in milliseconds for old values to decay to 50% weight
 * @param getNow - Optional function to get current time (for testing)
 */
export function ewma(
   halfLifeMs: number,
   getNow: () => number = Date.now,
): Collector {
   let value = 0;
   let lastTime = 0;
   let initialized = false;

   return {
      record(sample: number): void {
         const now = getNow();

         if (!initialized) {
            value = sample;
            initialized = true;
         } else {
            const elapsed = now - lastTime;
            const alpha = 1 - Math.exp((-elapsed / halfLifeMs) * Math.LN2);
            value = alpha * sample + (1 - alpha) * value;
         }

         lastTime = now;
      },

      get(): number {
         if (!initialized) {
            return 0;
         }

         // Apply time decay since last sample
         const elapsed = getNow() - lastTime;
         const decay = Math.exp((-elapsed / halfLifeMs) * Math.LN2);
         return value * decay;
      },
   };
}

/**
 * Create a sliding window collector with custom aggregation.
 * Keeps exact values within the time window.
 *
 * @param windowMs - Window size in milliseconds
 * @param aggregate - Function to combine values (default: average)
 * @param getNow - Optional function to get current time (for testing)
 */
export function sliding(
   windowMs: number,
   aggregate: (values: number[]) => number = avg,
   getNow: () => number = Date.now,
): Collector {
   const samples: { time: number; value: number }[] = [];

   function prune() {
      const cutoff = getNow() - windowMs;
      while (samples.length > 0 && samples[0].time < cutoff) {
         samples.shift();
      }
   }

   return {
      record(value: number): void {
         samples.push({ time: getNow(), value });
         prune();
      },

      get(): number {
         prune();
         if (samples.length === 0) {
            return 0;
         }
         return aggregate(samples.map((s) => s.value));
      },
   };
}

/**
 * Create a collector that tracks sum of values in a sliding window.
 * Useful for "requests in last N ms" metrics.
 *
 * @param windowMs - Window size in milliseconds
 * @param getNow - Optional function to get current time (for testing)
 */
export function slidingSum(
   windowMs: number,
   getNow: () => number = Date.now,
): Collector {
   return sliding(windowMs, sum, getNow);
}

/**
 * Create a collector that tracks count of samples in a sliding window.
 * Useful for throughput metrics (e.g., requests per second).
 *
 * @param windowMs - Window size in milliseconds
 * @param getNow - Optional function to get current time (for testing)
 */
export function slidingCount(
   windowMs: number,
   getNow: () => number = Date.now,
): Collector {
   return sliding(windowMs, (values) => values.length, getNow);
}

// ============================================================
// HELPER FUNCTIONS
// ============================================================

function avg(values: number[]): number {
   if (values.length === 0) {
      return 0;
   }
   return values.reduce((a, b) => a + b, 0) / values.length;
}

function sum(values: number[]): number {
   return values.reduce((a, b) => a + b, 0);
}
