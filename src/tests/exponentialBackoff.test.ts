import { describe, expect, it } from "vitest";
import { exponentialBackoff } from "../basic";
import { xtraFetch } from "../client";

describe("exponentialBackoff middleware", () => {
   it("retries on network errors with exponential backoff", async () => {
      const attempts: number[] = [];

      let prevTime = Date.now();
      const mockFetch = async () => {
         attempts.push(Math.round((Date.now() - prevTime) / 100));
         prevTime = Date.now();

         if (attempts.length < 3) {
            throw new Error("Network error");
         }

         return new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { "content-type": "application/json" },
         });
      };

      const { fetch } = xtraFetch(mockFetch).with(
         exponentialBackoff({
            maxRetries: 3,
            initialDelay: 100,
         }),
      );

      const result = await fetch("https://api.example.com/flaky");

      expect(result).toEqual({
         success: true,
         error: null,
         body: { success: true },
      });

      expect(attempts).toEqual([0, 1, 2]);
   });

   it("retries on 5xx status codes", async () => {
      let attemptCount = 0;

      const mockFetch = async () => {
         attemptCount++;

         if (attemptCount < 3) {
            return new Response(
               JSON.stringify({ error: "Service Unavailable" }),
               {
                  status: 503,
                  headers: { "content-type": "application/json" },
               },
            );
         }

         return new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { "content-type": "application/json" },
         });
      };

      const { fetch } = xtraFetch(mockFetch).with(
         exponentialBackoff({
            maxRetries: 3,
            initialDelay: 10,
         }),
      );

      const result = await fetch("https://api.example.com/server-error");

      expect(result).toEqual({
         success: true,
         error: null,
         body: { success: true },
      });
      expect(attemptCount).toBe(3);
   });

   it("stops retrying after maxRetries", async () => {
      let attemptCount = 0;

      const mockFetch = async () => {
         attemptCount++;
         return new Response(
            JSON.stringify({ error: "Internal Server Error" }),
            {
               status: 500,
               headers: { "content-type": "application/json" },
            },
         );
      };

      const { fetch } = xtraFetch(mockFetch).with(
         exponentialBackoff({
            maxRetries: 2,
            initialDelay: 10,
         }),
      );

      const result = await fetch("https://api.example.com/always-fails");

      expect(result).toEqual({
         error: { status: 500, body: { error: "Internal Server Error" } },
         success: false,
         body: null,
      });
      expect(attemptCount).toBe(3); // Initial + 2 retries
   });

   it("does not retry on 4xx errors by default", async () => {
      let attemptCount = 0;

      const mockFetch = async () => {
         attemptCount++;
         return new Response(JSON.stringify({ error: "Not Found" }), {
            status: 404,
            headers: { "content-type": "application/json" },
         });
      };

      const { fetch } = xtraFetch(mockFetch).with(
         exponentialBackoff({
            maxRetries: 3,
            initialDelay: 10,
         }),
      );

      const result = await fetch("https://api.example.com/not-found");

      expect(result).toEqual({
         error: { status: 404, body: { error: "Not Found" } },
         success: false,
         body: null,
      });
      expect(attemptCount).toBe(1); // No retries
   });
});
