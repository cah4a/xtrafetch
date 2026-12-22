import { describe, expect, it } from "vitest";
import { baseUrl, exponentialBackoff, headers } from "../basic";
import { xtraFetch } from "../client";

describe("baseUrl with middleware chain", () => {
   it("should work without additional middleware (backward compatible)", async () => {
      let callCount = 0;
      const mockFetch = async (input: RequestInfo | URL) => {
         callCount++;
         const url = input.toString();
         expect(url).toBe("https://api.example.com/users");
         return new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { "content-type": "application/json" },
         });
      };

      const { fetch } = xtraFetch(mockFetch).with(
         baseUrl("https://api.example.com"),
      );

      const result = await fetch("/users");

      expect(result).toEqual({
         success: true,
         error: null,
         body: { success: true },
      });
      expect(callCount).toBe(1);
   });

   it("should compose with headers middleware", async () => {
      let capturedHeaders: Record<string, string> = {};
      const mockFetch = async (
         input: RequestInfo | URL,
         options?: RequestInit,
      ) => {
         const url = input.toString();
         expect(url).toBe("https://api.example.com/users");
         const reqHeaders = options?.headers as Record<string, string>;
         capturedHeaders = reqHeaders;

         return new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { "content-type": "application/json" },
         });
      };

      const { fetch } = xtraFetch(mockFetch).with(
         baseUrl(
            "https://api.example.com",
            headers({ "X-API-Key": "secret-key" }),
         ),
      );

      const result = await fetch("/users");

      expect(result).toEqual({
         success: true,
         error: null,
         body: { success: true },
      });
      expect(capturedHeaders["X-API-Key"]).toBe("secret-key");
   });

   it("should compose with multiple middleware", async () => {
      let capturedHeaders: Record<string, string> = {};
      const mockFetch = async (
         input: RequestInfo | URL,
         options?: RequestInit,
      ) => {
         const url = input.toString();
         expect(url).toBe("https://api.example.com/users");
         const reqHeaders = options?.headers as Record<string, string>;
         capturedHeaders = reqHeaders;

         return new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { "content-type": "application/json" },
         });
      };

      const { fetch } = xtraFetch(mockFetch).with(
         baseUrl(
            "https://api.example.com",
            headers({ "X-API-Key": "secret-key" }),
            headers({ "X-Custom": "value" }),
         ),
      );

      const result = await fetch("/users");

      expect(result).toEqual({
         success: true,
         error: null,
         body: { success: true },
      });
      expect(capturedHeaders["X-API-Key"]).toBe("secret-key");
      expect(capturedHeaders["X-Custom"]).toBe("value");
   });

   it("should work with exponentialBackoff middleware", async () => {
      let attemptCount = 0;

      const mockFetch = async () => {
         attemptCount++;

         if (attemptCount < 2) {
            throw new Error("Network error");
         }

         return new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { "content-type": "application/json" },
         });
      };

      const { fetch } = xtraFetch(mockFetch).with(
         baseUrl(
            "https://api.example.com",
            exponentialBackoff({ maxRetries: 3, initialDelay: 10 }),
         ),
      );

      const result = await fetch("/users");

      expect(result).toEqual({
         success: true,
         error: null,
         body: { success: true },
      });
      expect(attemptCount).toBe(2);
   });

   it("should apply middleware in order", async () => {
      const executionOrder: string[] = [];

      const trackingMiddleware = (name: string) => {
         return async (ctx: { next: () => Promise<unknown> }) => {
            executionOrder.push(`${name}-before`);
            const result = await ctx.next();
            executionOrder.push(`${name}-after`);
            return result;
         };
      };

      const mockFetch = async () => {
         executionOrder.push("fetch");
         return new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { "content-type": "application/json" },
         });
      };

      const { fetch } = xtraFetch(mockFetch).with(
         baseUrl(
            "https://api.example.com",
            trackingMiddleware("first"),
            trackingMiddleware("second"),
         ),
      );

      await fetch("/users");

      expect(executionOrder).toEqual([
         "first-before",
         "second-before",
         "fetch",
         "second-after",
         "first-after",
      ]);
   });
});
