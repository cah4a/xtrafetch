import { describe, expect, it } from "vitest";
import { alternatives, baseUrl, headers, limiter } from "../basic";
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
});
