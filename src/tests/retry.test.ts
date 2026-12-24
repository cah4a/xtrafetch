import { afterEach, describe, expect, it, vi } from "vitest";
import { headers, parser } from "../basic";
import { xtraFetch } from "../client";
import { NetworkError } from "../response";
import { exponential, jitter, type RetryOptions, retry } from "../retry";

describe("retry middleware", () => {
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
         retry({
            maxRetries: 3,
            delay: exponential({ initial: 100 }),
         }),
      );

      const result = await fetch("https://api.example.com/flaky");

      expect(result).toMatchObject({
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
         retry({
            maxRetries: 3,
            delay: 10,
         }),
      );

      const result = await fetch("https://api.example.com/server-error");

      expect(result).toMatchObject({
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
         retry({
            maxRetries: 2,
            delay: 10,
         }),
      );

      const result = await fetch("https://api.example.com/always-fails");

      expect(result).toMatchObject({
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
         retry({
            maxRetries: 3,
            delay: 10,
         }),
      );

      const result = await fetch("https://api.example.com/not-found");

      expect(result).toMatchObject({
         error: { status: 404, body: { error: "Not Found" } },
         success: false,
         body: null,
      });
      expect(attemptCount).toBe(1); // No retries
   });

   it("repeats only GET and HEAD unless the caller lists other methods", async () => {
      const sentMethods = async (
         options: RetryOptions,
         ...methods: string[]
      ) => {
         const sent: string[] = [];
         const { fetch } = xtraFetch(async (_url, init) => {
            sent.push(String(init?.method));
            return new Response(null, { status: 503 });
         }).with(retry({ maxRetries: 1, delay: 0, ...options }));

         for (const method of methods) {
            await fetch("https://api.example.com/", { method });
         }
         return sent;
      };

      expect(
         await sentMethods({}, "GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"),
      ).toEqual([
         "GET",
         "GET",
         "HEAD",
         "HEAD",
         "POST",
         "PUT",
         "PATCH",
         "DELETE",
      ]);
      expect(await sentMethods({ methods: ["put"] }, "GET", "PUT")).toEqual([
         "GET",
         "PUT",
         "PUT",
      ]);
   });

   it("labels connection failures as NetworkError and retries them", async () => {
      const refused = new TypeError("fetch failed");
      const dropped = new TypeError("terminated");
      const failures = [
         () => Promise.reject(refused),
         async () =>
            new Response(
               new ReadableStream({ start: (stream) => stream.error(dropped) }),
            ),
      ];

      for (const respond of failures) {
         const send = vi.fn(respond);
         const { fetch } = xtraFetch(send).with(
            retry({ maxRetries: 1, delay: 0 }),
         );

         const { error } = await fetch("https://api.example.com/");
         expect(error).toBeInstanceOf(NetworkError);
         expect(send).toHaveBeenCalledTimes(2);
      }
   });

   it("does not retry failures without proof that they are temporary", async () => {
      const json = { headers: { "content-type": "application/json" } };
      const send = vi.fn(async () => new Response("{broken", json));
      const base = xtraFetch(send);
      const options = { maxRetries: 1, delay: 0 };

      const invalid = await base
         .with(retry(options))
         .fetch("https://api.example.com/");
      expect(invalid.error).toBeInstanceOf(SyntaxError);
      expect(send).toHaveBeenCalledTimes(1);

      const bug = new Error("parser bug");
      const failed = await base
         .with(
            parser("application/json", () => {
               throw bug;
            }),
         )
         .with(retry(options))
         .fetch("https://api.example.com/");
      expect(failed.error).toBe(bug);
      expect(send).toHaveBeenCalledTimes(2);

      const middleware = vi.fn(() => {
         throw bug;
      });
      await expect(
         base
            .with(headers({}), middleware, retry(options))
            .fetch("https://api.example.com/"),
      ).rejects.toBe(bug);
      expect(middleware).toHaveBeenCalledTimes(1);
   });

   it("keeps the status of a failed response with invalid JSON", async () => {
      const send = vi.fn(
         async () =>
            new Response("<html>", {
               status: 502,
               headers: { "content-type": "application/json" },
            }),
      );
      const { fetch } = xtraFetch(send).with(
         retry({ maxRetries: 1, delay: 0 }),
      );

      expect((await fetch("https://api.example.com/")).error).toEqual({
         status: 502,
         body: "<html>",
      });
      expect(send).toHaveBeenCalledTimes(2);
   });

   it("waits 50, 100 and 200 ms by default", async () => {
      expect(await attemptTimes({})).toEqual([0, 50, 150, 350]);
   });

   it("scales each delay by a random factor with jitter", async () => {
      vi.spyOn(Math, "random").mockReturnValue(0.5);

      expect(await attemptTimes({ delay: jitter(100) })).toEqual([
         0, 50, 100, 150,
      ]);
      expect(
         await attemptTimes({
            delay: jitter(exponential({ initial: 100, max: 200 })),
         }),
      ).toEqual([0, 50, 150, 250]);
   });
});

afterEach(() => {
   vi.useRealTimers();
   vi.restoreAllMocks();
});

async function attemptTimes(options: RetryOptions) {
   vi.useFakeTimers();
   const start = Date.now();
   const times: number[] = [];
   const { fetch } = xtraFetch(async () => {
      times.push(Date.now() - start);
      throw new Error("offline");
   }).with(retry(options));

   const pending = fetch("https://api.example.com/");
   await vi.runAllTimersAsync();
   await pending;
   return times;
}
