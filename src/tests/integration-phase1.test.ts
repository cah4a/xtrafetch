import { describe, expect, it } from "vitest";
import { alternatives, baseUrl, bearer, headers, limiter } from "../basic";
import { xtraFetch } from "../client";

describe("Phase 1 Integration - alternatives + baseUrl + limiter", () => {
   it("should work with complete example from design", async () => {
      const calls: Array<{ url: string; headers: Record<string, string> }> = [];

      const mockFetch = async (
         input: RequestInfo | URL,
         options?: RequestInit,
      ) => {
         const url = input.toString();
         const reqHeaders = options?.headers as Record<string, string>;
         calls.push({ url, headers: reqHeaders });

         return new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { "content-type": "application/json" },
         });
      };

      const api = xtraFetch(mockFetch).with(
         alternatives([
            baseUrl(
               "https://api1.example.com",
               limiter({ requestsPerSecond: 100 }),
               headers({ "X-Server": "api1" }),
            ),
            baseUrl(
               "https://api2.example.com",
               bearer(() => "token2"),
               limiter({ requestsPerSecond: 50 }),
               headers({ "X-Server": "api2" }),
            ),
            baseUrl(
               "https://api3.example.com",
               headers({ "X-API-Key": "backup-key" }),
               headers({ "X-Server": "api3" }),
            ),
         ]),
      );

      // Make 4 requests - should round-robin through all 3 alternatives
      await api.fetch("/users");
      await api.fetch("/posts");
      await api.fetch("/comments");
      await api.fetch("/data");

      // Verify round-robin rotation
      expect(calls[0].url).toBe("https://api1.example.com/users");
      expect(calls[1].url).toBe("https://api2.example.com/posts");
      expect(calls[2].url).toBe("https://api3.example.com/comments");
      expect(calls[3].url).toBe("https://api1.example.com/data"); // Cycles back

      // Verify middleware chains applied correctly
      expect(calls[0].headers["X-Server"]).toBe("api1");
      expect(calls[1].headers["X-Server"]).toBe("api2");
      expect(calls[1].headers.authorization).toBe("Bearer token2");
      expect(calls[2].headers["X-Server"]).toBe("api3");
      expect(calls[2].headers["X-API-Key"]).toBe("backup-key");
   });

   it("should handle rate limiting independently per alternative", async () => {
      let callCount = 0;

      const mockFetch = async () => {
         callCount++;
         return new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { "content-type": "application/json" },
         });
      };

      const api = xtraFetch(mockFetch).with(
         alternatives([
            baseUrl(
               "https://api1.example.com",
               limiter({ requestsPerSecond: 2 }),
            ),
            baseUrl(
               "https://api2.example.com",
               limiter({ requestsPerSecond: 2 }),
            ),
         ]),
      );

      const startTime = Date.now();

      // Make 6 requests - should distribute across 2 alternatives
      // Each alternative gets 3 requests with limit of 2/sec
      // So each should take ~0.5s (2 immediate, 1 after 0.5s)
      await Promise.all([
         api.fetch("/test1"),
         api.fetch("/test2"),
         api.fetch("/test3"),
         api.fetch("/test4"),
         api.fetch("/test5"),
         api.fetch("/test6"),
      ]);

      const duration = Date.now() - startTime;

      expect(callCount).toBe(6);
      // Should take at least 0.5s (for the 3rd request on each alternative)
      expect(duration).toBeGreaterThanOrEqual(400);
   });

   it("should compose with other middleware outside alternatives", async () => {
      const calls: Array<{ url: string; headers: Record<string, string> }> = [];

      const mockFetch = async (
         input: RequestInfo | URL,
         options?: RequestInit,
      ) => {
         const url = input.toString();
         const reqHeaders = options?.headers as Record<string, string>;
         calls.push({ url, headers: reqHeaders });

         return new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { "content-type": "application/json" },
         });
      };

      const api = xtraFetch(mockFetch)
         .with(headers({ "X-Global": "global-value" }))
         .with(
            alternatives([
               baseUrl(
                  "https://api1.example.com",
                  headers({ "X-Local": "local1" }),
               ),
               baseUrl(
                  "https://api2.example.com",
                  headers({ "X-Local": "local2" }),
               ),
            ]),
         );

      await api.fetch("/test1");
      await api.fetch("/test2");

      // Both global and local headers should be present
      expect(calls[0].headers["X-Global"]).toBe("global-value");
      expect(calls[0].headers["X-Local"]).toBe("local1");
      expect(calls[1].headers["X-Global"]).toBe("global-value");
      expect(calls[1].headers["X-Local"]).toBe("local2");
   });
});
