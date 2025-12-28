import { describe, expect, it } from "vitest";
import { limiter } from "../basic";
import { xtraFetch } from "../client";

describe("limiter middleware", () => {
   it("should allow requests within rate limit", async () => {
      let callCount = 0;
      const mockFetch = async () => {
         callCount++;
         return new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { "content-type": "application/json" },
         });
      };

      const { fetch } = xtraFetch(mockFetch).with(
         limiter({ requestsPerSecond: 10 }),
      );

      // Make 3 requests quickly - all should succeed
      await Promise.all([fetch("/test1"), fetch("/test2"), fetch("/test3")]);

      expect(callCount).toBe(3);
   });

   it("should throttle requests exceeding rate limit", async () => {
      let callCount = 0;
      const mockFetch = async () => {
         callCount++;
         return new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { "content-type": "application/json" },
         });
      };

      const { fetch } = xtraFetch(mockFetch).with(
         limiter({ requestsPerSecond: 2 }), // 2 requests per second
      );

      const startTime = Date.now();

      // Make 4 requests - should take at least 1.5 seconds
      // (2 immediate, 2 after 1 second)
      await Promise.all([
         fetch("/test1"),
         fetch("/test2"),
         fetch("/test3"),
         fetch("/test4"),
      ]);

      const duration = Date.now() - startTime;

      expect(callCount).toBe(4);
      // Should take at least 1 second (for the 3rd and 4th requests)
      expect(duration).toBeGreaterThanOrEqual(900); // Allow some margin
   });

   it("should support requestsPerMinute", async () => {
      let callCount = 0;
      const mockFetch = async () => {
         callCount++;
         return new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { "content-type": "application/json" },
         });
      };

      const { fetch } = xtraFetch(mockFetch).with(
         limiter({ requestsPerMinute: 120 }), // 2 per second
      );

      const startTime = Date.now();

      // Make 4 requests
      await Promise.all([
         fetch("/test1"),
         fetch("/test2"),
         fetch("/test3"),
         fetch("/test4"),
      ]);

      const duration = Date.now() - startTime;

      expect(callCount).toBe(4);
      expect(duration).toBeGreaterThanOrEqual(900);
   });

   it("should refill tokens over time", async () => {
      let callCount = 0;
      const mockFetch = async () => {
         callCount++;
         return new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { "content-type": "application/json" },
         });
      };

      const { fetch } = xtraFetch(mockFetch).with(
         limiter({ requestsPerSecond: 2 }),
      );

      // Use up tokens
      await Promise.all([fetch("/test1"), fetch("/test2")]);

      // Wait for tokens to refill
      await new Promise((resolve) => setTimeout(resolve, 600));

      const startTime = Date.now();

      // Should have at least 1 token refilled
      await fetch("/test3");

      const duration = Date.now() - startTime;

      expect(callCount).toBe(3);
      // Should be immediate since we waited for refill
      expect(duration).toBeLessThan(100);
   });

   it("should work with multiple independent limiters", async () => {
      let callCount1 = 0;
      let callCount2 = 0;

      const mockFetch1 = async () => {
         callCount1++;
         return new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { "content-type": "application/json" },
         });
      };

      const mockFetch2 = async () => {
         callCount2++;
         return new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { "content-type": "application/json" },
         });
      };

      const { fetch: fetch1 } = xtraFetch(mockFetch1).with(
         limiter({ requestsPerSecond: 10 }),
      );

      const { fetch: fetch2 } = xtraFetch(mockFetch2).with(
         limiter({ requestsPerSecond: 10 }),
      );

      // Each should have independent rate limits
      await Promise.all([fetch1("/test"), fetch2("/test")]);

      expect(callCount1).toBe(1);
      expect(callCount2).toBe(1);
   });
});
