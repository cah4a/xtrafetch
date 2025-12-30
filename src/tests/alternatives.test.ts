import { describe, expect, it, vi } from "vitest";
import {
   alternatives,
   baseUrl,
   bearer,
   eventListener,
   headers,
   limiter,
} from "../basic";
import { xtraFetch } from "../client";

describe("alternatives middleware", () => {
   it("should rotate through alternatives using round-robin", async () => {
      const calls: string[] = [];

      const mockFetch = async (input: RequestInfo | URL) => {
         const url = input.toString();
         calls.push(url);
         return new Response(JSON.stringify({ url }), {
            status: 200,
            headers: { "content-type": "application/json" },
         });
      };

      const { fetch } = xtraFetch(mockFetch).with(
         alternatives([
            baseUrl("https://api1.example.com"),
            baseUrl("https://api2.example.com"),
            baseUrl("https://api3.example.com"),
         ]),
      );

      await fetch("/users");
      await fetch("/posts");
      await fetch("/comments");
      await fetch("/data");

      expect(calls).toEqual([
         "https://api1.example.com/users",
         "https://api2.example.com/posts",
         "https://api3.example.com/comments",
         "https://api1.example.com/data", // Cycles back to first
      ]);
   });

   it("should work with single alternative", async () => {
      const calls: string[] = [];

      const mockFetch = async (input: RequestInfo | URL) => {
         const url = input.toString();
         calls.push(url);
         return new Response(JSON.stringify({ url }), {
            status: 200,
            headers: { "content-type": "application/json" },
         });
      };

      const { fetch } = xtraFetch(mockFetch).with(
         alternatives([baseUrl("https://api.example.com")]),
      );

      await fetch("/test1");
      await fetch("/test2");

      expect(calls).toEqual([
         "https://api.example.com/test1",
         "https://api.example.com/test2",
      ]);
   });

   it("should apply middleware chain for each alternative", async () => {
      const capturedHeaders: Record<string, string>[] = [];

      const mockFetch = async (
         _input: RequestInfo | URL,
         options?: RequestInit,
      ) => {
         const reqHeaders = options?.headers as Record<string, string>;
         capturedHeaders.push(reqHeaders);

         return new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { "content-type": "application/json" },
         });
      };

      const { fetch } = xtraFetch(mockFetch).with(
         alternatives([
            baseUrl("https://api1.example.com", headers({ "X-API": "key1" })),
            baseUrl("https://api2.example.com", headers({ "X-API": "key2" })),
         ]),
      );

      await fetch("/test1");
      await fetch("/test2");
      await fetch("/test3");

      expect(capturedHeaders[0]["X-API"]).toBe("key1");
      expect(capturedHeaders[1]["X-API"]).toBe("key2");
      expect(capturedHeaders[2]["X-API"]).toBe("key1"); // Cycles back
   });

   it("should work with limiter in each alternative", async () => {
      let callCount = 0;

      const mockFetch = async () => {
         callCount++;
         return new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { "content-type": "application/json" },
         });
      };

      const { fetch } = xtraFetch(mockFetch).with(
         alternatives([
            baseUrl(
               "https://api1.example.com",
               limiter({ requestsPerSecond: 10 }),
            ),
            baseUrl(
               "https://api2.example.com",
               limiter({ requestsPerSecond: 10 }),
            ),
         ]),
      );

      // Each alternative has its own limiter, so both should allow requests
      await Promise.all([fetch("/test1"), fetch("/test2"), fetch("/test3")]);

      expect(callCount).toBe(3);
   });

   it("should maintain independent state per client instance", async () => {
      const calls1: string[] = [];
      const calls2: string[] = [];

      const mockFetch1 = async (input: RequestInfo | URL) => {
         const url = input.toString();
         calls1.push(url);
         return new Response(JSON.stringify({ url }), {
            status: 200,
            headers: { "content-type": "application/json" },
         });
      };

      const mockFetch2 = async (input: RequestInfo | URL) => {
         const url = input.toString();
         calls2.push(url);
         return new Response(JSON.stringify({ url }), {
            status: 200,
            headers: { "content-type": "application/json" },
         });
      };

      const { fetch: fetch1 } = xtraFetch(mockFetch1).with(
         alternatives([
            baseUrl("https://api1.example.com"),
            baseUrl("https://api2.example.com"),
         ]),
      );

      const { fetch: fetch2 } = xtraFetch(mockFetch2).with(
         alternatives([
            baseUrl("https://api1.example.com"),
            baseUrl("https://api2.example.com"),
         ]),
      );

      // Each client should have independent round-robin state
      await fetch1("/test");
      await fetch2("/test");
      await fetch1("/test");

      expect(calls1[0]).toBe("https://api1.example.com/test");
      expect(calls1[1]).toBe("https://api2.example.com/test");
      expect(calls2[0]).toBe("https://api1.example.com/test");
   });

   it("should compose with complex middleware chains", async () => {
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

   it("should compose with middleware outside alternatives", async () => {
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

   it("should emit alternatives:selected event", async () => {
      const selectedHandler = vi.fn();

      const mockFetch = async () => {
         return new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { "content-type": "application/json" },
         });
      };

      // eventListener must come AFTER alternatives in the chain
      const api = xtraFetch(mockFetch)
         .with(
            alternatives([
               baseUrl("https://api1.example.com"),
               baseUrl("https://api2.example.com"),
            ]),
         )
         .with(
            eventListener({
               "alternatives:selected": selectedHandler,
            }),
         );

      await api.fetch("/test1");
      await api.fetch("/test2");

      expect(selectedHandler).toHaveBeenCalledTimes(2);
      expect(selectedHandler.mock.calls[0][0]).toEqual({
         index: 0,
         strategy: "round-robin",
      });
      expect(selectedHandler.mock.calls[1][0]).toEqual({
         index: 1,
         strategy: "round-robin",
      });
   });

   it("should use least-loaded strategy based on limiter capacity", async () => {
      const calls: string[] = [];

      const mockFetch = async (input: RequestInfo | URL) => {
         const url = input.toString();
         calls.push(url);
         // Simulate slow response for api1
         if (url.includes("api1")) {
            await new Promise((r) => setTimeout(r, 50));
         }
         return new Response(JSON.stringify({ url }), {
            status: 200,
            headers: { "content-type": "application/json" },
         });
      };

      const api = xtraFetch(mockFetch).with(
         alternatives(
            [
               baseUrl(
                  "https://api1.example.com",
                  limiter({ requestsPerSecond: 1 }),
               ),
               baseUrl(
                  "https://api2.example.com",
                  limiter({ requestsPerSecond: 10 }),
               ),
            ],
            { strategy: "least-loaded" },
         ),
      );

      // First request goes to api1 (both have full capacity initially)
      await api.fetch("/test1");

      // Second request should prefer api2 (higher capacity)
      await api.fetch("/test2");

      // api2 should be preferred due to higher capacity
      expect(calls[1]).toContain("api2");
   });
});
