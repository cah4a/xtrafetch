import { describe, expect, it } from "vitest";
import { ewma, sliding, slidingCount, slidingSum } from "../stats";

describe("stats collectors", () => {
   describe("ewma", () => {
      it("should return 0 when no samples recorded", () => {
         const collector = ewma(1000);
         expect(collector.get()).toBe(0);
      });

      it("should return first sample value immediately after recording", () => {
         const now = 0;
         const collector = ewma(1000, () => now);

         collector.record(100);
         expect(collector.get()).toBe(100);
      });

      it("should weight recent values more heavily", () => {
         let now = 0;
         const collector = ewma(1000, () => now);

         collector.record(0);
         now += 1000; // Advance by 1 half-life
         collector.record(100);

         // After 1 half-life, alpha = 0.5, so value = 0.5 * 100 + 0.5 * 0 = 50
         const result = collector.get();
         expect(result).toBeCloseTo(50, 5);

         // Recording another value should move it further
         now += 1000;
         collector.record(100);
         // value = 0.5 * 100 + 0.5 * 50 = 75
         expect(collector.get()).toBeCloseTo(75, 5);
      });

      it("should decay value over time", () => {
         let now = 0;
         const collector = ewma(1000, () => now);

         collector.record(100);
         expect(collector.get()).toBe(100);

         // After 1 half-life, value should be ~50
         now += 1000;
         expect(collector.get()).toBeCloseTo(50, 1);

         // After 2 half-lives, value should be ~25
         now += 1000;
         expect(collector.get()).toBeCloseTo(25, 1);
      });

      it("should work for error rate tracking (0/1 signals)", () => {
         let now = 0;
         const errorRate = ewma(1000, () => now);

         // Record some successes (0) and errors (1)
         errorRate.record(0); // success
         now += 100;
         errorRate.record(0); // success
         now += 100;
         errorRate.record(1); // error
         now += 100;
         errorRate.record(0); // success

         // Error rate should be low (mostly successes)
         expect(errorRate.get()).toBeLessThan(0.5);
         expect(errorRate.get()).toBeGreaterThan(0);
      });

      it("should work for latency tracking", () => {
         let now = 0;
         const latency = ewma(1000, () => now);

         latency.record(100);
         now += 100;
         latency.record(150);
         now += 100;
         latency.record(120);

         // Should be weighted average, closer to recent values
         const result = latency.get();
         expect(result).toBeGreaterThan(100);
         expect(result).toBeLessThan(150);
      });
   });

   describe("sliding", () => {
      it("should return 0 when no samples recorded", () => {
         const collector = sliding(1000);
         expect(collector.get()).toBe(0);
      });

      it("should compute average of values in window", () => {
         const now = 0;
         const collector = sliding(1000, undefined, () => now);

         collector.record(10);
         collector.record(20);
         collector.record(30);

         expect(collector.get()).toBe(20); // Average of 10, 20, 30
      });

      it("should drop values outside the window", () => {
         let now = 0;
         const collector = sliding(1000, undefined, () => now);

         collector.record(100); // This will be dropped
         now += 600;
         collector.record(10);
         now += 600; // First sample is now 1200ms old, outside 1000ms window
         collector.record(20);

         expect(collector.get()).toBe(15); // Average of 10, 20 (100 dropped)
      });

      it("should support custom aggregation functions", () => {
         const now = 0;
         const max = (values: number[]) => Math.max(...values);
         const collector = sliding(1000, max, () => now);

         collector.record(10);
         collector.record(50);
         collector.record(30);

         expect(collector.get()).toBe(50); // Max value
      });
   });

   describe("slidingSum", () => {
      it("should return sum of values in window", () => {
         const now = 0;
         const collector = slidingSum(1000, () => now);

         collector.record(10);
         collector.record(20);
         collector.record(30);

         expect(collector.get()).toBe(60);
      });

      it("should drop values outside the window", () => {
         let now = 0;
         const collector = slidingSum(1000, () => now);

         collector.record(100);
         now += 1100; // Outside window
         collector.record(10);
         collector.record(20);

         expect(collector.get()).toBe(30); // 100 dropped
      });
   });

   describe("slidingCount", () => {
      it("should return count of samples in window", () => {
         const now = 0;
         const collector = slidingCount(1000, () => now);

         collector.record(1);
         collector.record(1);
         collector.record(1);

         expect(collector.get()).toBe(3);
      });

      it("should work for requests-per-second calculation", () => {
         let now = 0;
         const rps = slidingCount(1000, () => now);

         // Simulate 5 requests in 1 second
         for (let i = 0; i < 5; i++) {
            rps.record(1);
            now += 200;
         }

         expect(rps.get()).toBe(5);
      });
   });

   describe("real-world usage patterns", () => {
      it("should track error rate with ewma", () => {
         let now = 0;
         const errorRate = ewma(10_000, () => now); // 10s half-life

         // Simulate a healthy service: mostly successes with occasional errors
         // Record 19 successes, then 1 error, repeat
         for (let i = 0; i < 100; i++) {
            errorRate.record(i % 20 === 0 ? 1 : 0); // 5% errors
            now += 10; // Small time increments to minimize decay between samples
         }

         // EWMA will be influenced by most recent values
         // With small time increments, it should reflect recent error rate
         const rate = errorRate.get();
         expect(rate).toBeGreaterThanOrEqual(0);
         expect(rate).toBeLessThanOrEqual(1);
      });

      it("should detect degradation quickly with ewma", () => {
         let now = 0;
         const errorRate = ewma(100, () => now); // 100ms half-life for very fast response

         // Start healthy - record many successes
         for (let i = 0; i < 20; i++) {
            errorRate.record(0);
            now += 50;
         }
         const healthyRate = errorRate.get();
         expect(healthyRate).toBeLessThan(0.1);

         // Service degrades - 100% errors
         for (let i = 0; i < 20; i++) {
            errorRate.record(1);
            now += 50;
         }

         const degradedRate = errorRate.get();

         // Key assertion: degraded rate should be MUCH higher than healthy rate
         expect(degradedRate).toBeGreaterThan(healthyRate + 0.5);
         // And should be reasonably high (above 0.6)
         expect(degradedRate).toBeGreaterThan(0.6);
      });

      it("should track latency percentiles with sliding window", () => {
         let now = 0;
         const p95 = sliding(
            10_000,
            (values) => {
               if (values.length === 0) {
                  return 0;
               }
               const sorted = [...values].sort((a, b) => a - b);
               const idx = Math.floor(sorted.length * 0.95);
               return sorted[Math.min(idx, sorted.length - 1)];
            },
            () => now,
         );

         // Simulate latencies: mostly fast with some slow
         const latencies = [
            50, 55, 48, 52, 51, 49, 53, 500, 47, 54, 51, 48, 52, 50, 49, 51, 53,
            48, 52, 50,
         ];

         for (const latency of latencies) {
            p95.record(latency);
            now += 100;
         }

         // P95 should catch the outlier (500ms)
         expect(p95.get()).toBeGreaterThan(100);
      });

      it("should track throughput with slidingCount", () => {
         let now = 0;
         const requestsPerSecond = slidingCount(1000, () => now);

         // Simulate burst of 10 requests in 500ms
         for (let i = 0; i < 10; i++) {
            requestsPerSecond.record(1);
            now += 50;
         }

         expect(requestsPerSecond.get()).toBe(10);

         // Wait for window to slide
         now += 1000;
         expect(requestsPerSecond.get()).toBe(0);
      });

      it("should support multiple independent collectors", () => {
         let now = 0;
         const getNow = () => now;

         // Simulate two alternatives
         const alt1ErrorRate = ewma(5000, getNow);
         const alt2ErrorRate = ewma(5000, getNow);

         // Alt1: 20% error rate
         for (let i = 0; i < 10; i++) {
            alt1ErrorRate.record(i % 5 === 0 ? 1 : 0);
            now += 100;
         }

         // Alt2: 50% error rate
         for (let i = 0; i < 10; i++) {
            alt2ErrorRate.record(i % 2 === 0 ? 1 : 0);
            now += 100;
         }

         expect(alt1ErrorRate.get()).toBeLessThan(alt2ErrorRate.get());
      });
   });
});
