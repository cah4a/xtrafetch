import { describe, expect, it } from "vitest";
import { baseUrl, bearer, failover, race, xtraFetch } from "..";

it.each([failover, race])(
   "%s never duplicates writes or replays a request body",
   async (strategy) => {
      const attempts: string[] = [];
      const { fetch } = xtraFetch(async (url) => {
         attempts.push(String(url));
         return new Response("unavailable", { status: 503 });
      }).with(
         strategy(),
         baseUrl("https://a.example"),
         baseUrl("https://b.example"),
      );

      await fetch("/order", { method: "POST" });
      await fetch("/payload", { method: "GET", body: "data" });
      expect(attempts).toEqual([
         "https://a.example/order",
         "https://a.example/payload",
      ]);
   },
);

describe("failover", () => {
   it("stops on a client error or a caller abort", async () => {
      const controller = new AbortController();
      const attempts: string[] = [];
      const { fetch } = xtraFetch(async (url, options) => {
         attempts.push(String(url));
         if (options?.signal) {
            controller.abort();
            options.signal.throwIfAborted();
         }
         return new Response("missing", { status: 404 });
      }).with(
         failover(),
         baseUrl("https://a.example"),
         baseUrl("https://b.example"),
      );

      expect((await fetch("/missing")).error).toEqual({
         status: 404,
         body: "missing",
      });
      await fetch("/cancel", { signal: controller.signal });
      expect(attempts).toEqual([
         "https://a.example/missing",
         "https://a.example/cancel",
      ]);
   });

   it("tries each endpoint in order with its own credentials", async () => {
      const attempts: string[] = [];
      const { fetch } = xtraFetch(async (url, options) => {
         const auth = new Headers(options?.headers).get("authorization");
         attempts.push(`${url} ${auth}`);
         if (attempts.length === 1) {
            throw new Error("offline");
         }
         return new Response("ok", {
            status: attempts.length === 2 ? 503 : 200,
         });
      }).with(
         failover(),
         baseUrl(
            "https://a.example",
            bearer(() => "a"),
         ),
         baseUrl(
            "https://b.example",
            bearer(() => "b"),
         ),
         baseUrl("https://c.example"),
      );

      expect((await fetch("/items")).body).toBe("ok");
      expect(attempts).toEqual([
         "https://a.example/items Bearer a",
         "https://b.example/items Bearer b",
         "https://c.example/items null",
      ]);
   });
});

describe("race", () => {
   it("returns the first registered branch's error if no branch succeeds", async () => {
      const { fetch } = xtraFetch(async (url) => {
         const { hostname } = new URL(String(url));
         return new Response(hostname, { status: 503 });
      }).with(
         race(),
         baseUrl("https://a.example"),
         baseUrl("https://b.example"),
      );
      expect((await fetch("/items")).error).toEqual({
         status: 503,
         body: "a.example",
      });
   });

   it("forwards caller cancellation to every pending request", async () => {
      const controller = new AbortController();
      const aborted = new Error("aborted");
      const cancelled: string[] = [];
      const { fetch } = xtraFetch(
         (url, options) =>
            new Promise<Response>((_, reject) => {
               const signal = options?.signal;
               signal?.addEventListener("abort", () => {
                  cancelled.push(String(url));
                  reject(signal.reason);
               });
            }),
      ).with(
         race(),
         baseUrl("https://a.example"),
         baseUrl("https://b.example"),
      );

      const pending = fetch("/x", { signal: controller.signal });
      controller.abort(aborted);
      expect((await pending).error).toBe(aborted);
      expect(cancelled).toEqual(["https://a.example/x", "https://b.example/x"]);
   });

   it("skips a fast failure, returns the first success and aborts unfinished branches", async () => {
      const started: string[] = [];
      const cancelled: string[] = [];
      const { fetch } = xtraFetch(async (url, options) => {
         const { hostname } = new URL(String(url));
         started.push(hostname);
         if (hostname === "a.example") {
            return new Response("unavailable", { status: 503 });
         }
         if (hostname === "b.example") {
            return new Promise<Response>((_, reject) => {
               options?.signal?.addEventListener("abort", () => {
                  cancelled.push(hostname);
                  reject(new Error("cancelled"));
               });
            });
         }
         return new Response("ok");
      }).with(
         race(),
         baseUrl("https://a.example"),
         baseUrl("https://b.example"),
         baseUrl("https://c.example"),
      );

      expect((await fetch("/items")).body).toBe("ok");
      expect(started).toEqual(["a.example", "b.example", "c.example"]);
      expect(cancelled).toEqual(["b.example"]);
   });
});
