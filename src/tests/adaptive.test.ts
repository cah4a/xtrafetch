import { afterEach, describe, expect, it, vi } from "vitest";
import { baseUrl, fastest, healthiest, xtraFetch } from "..";

afterEach(() => {
   vi.restoreAllMocks();
});

it("rejects invalid observation intervals", () => {
   expect(() => healthiest({ cooldownMs: -1 })).toThrow(RangeError);
   expect(() => fastest({ cooldownMs: NaN })).toThrow(RangeError);
   expect(() => fastest({ sampleIntervalMs: 0 })).toThrow(RangeError);
   expect(() => fastest({ sampleIntervalMs: Infinity })).toThrow(RangeError);
});

describe("fastest", () => {
   it("sends traffic to a measured endpoint while a stale one is being checked", async () => {
      let now = 0;
      vi.spyOn(performance, "now").mockImplementation(() => now);
      const release: (() => void)[] = [];
      const { fetch } = xtraFetch(async (url) => {
         const { hostname, pathname } = new URL(String(url));
         if (pathname === "/hold") {
            await new Promise<void>((resolve) => release.push(resolve));
         }
         now += hostname === "a.example" ? 5 : 20;
         return new Response(hostname);
      }).with(
         fastest({ sampleIntervalMs: 100 }),
         baseUrl("https://a.example"),
         baseUrl("https://b.example"),
      );

      await fetch("/1");
      await fetch("/2");
      now = 105;
      const checking = fetch("/hold");
      const next = await fetch("/3");
      release[0]();
      expect((await checking).body).toBe("a.example");
      expect(next.body).toBe("b.example");
   });

   it("samples each endpoint, prefers lower latency and rechecks stale measurements", async () => {
      let now = 0;
      vi.spyOn(performance, "now").mockImplementation(() => now);
      const { fetch } = xtraFetch(async (url) => {
         const { hostname } = new URL(String(url));
         now += hostname === "a.example" ? 20 : 5;
         return new Response(hostname);
      }).with(
         fastest({ sampleIntervalMs: 100 }),
         baseUrl("https://a.example"),
         baseUrl("https://b.example"),
      );

      expect((await fetch("/1")).body).toBe("a.example");
      expect((await fetch("/2")).body).toBe("b.example");
      expect((await fetch("/3")).body).toBe("b.example");
      now = 120;
      expect((await fetch("/4")).body).toBe("a.example");
      expect((await fetch("/5")).body).toBe("b.example");
   });
});

describe("healthiest", () => {
   it("ignores caller cancellation and ordinary client errors", async () => {
      const { fetch } = xtraFetch(async (url, options) => {
         options?.signal?.throwIfAborted();
         const { hostname, pathname } = new URL(String(url));
         return new Response(hostname, {
            status: pathname === "/missing" ? 404 : 200,
         });
      }).with(
         healthiest(),
         baseUrl("https://a.example"),
         baseUrl("https://b.example"),
      );

      await fetch("/missing");
      expect((await fetch("/1")).body).toBe("b.example");
      expect((await fetch("/2")).body).toBe("a.example");
      const controller = new AbortController();
      controller.abort();
      await fetch("/cancelled", { signal: controller.signal });
      expect((await fetch("/3")).body).toBe("a.example");
      expect((await fetch("/4")).body).toBe("b.example");
   });

   it("tries the earliest recovery when every endpoint is cooling down", async () => {
      let now = 0;
      vi.spyOn(performance, "now").mockImplementation(() => now);
      const { fetch } = xtraFetch(async (url) => {
         const { hostname, pathname } = new URL(String(url));
         if (pathname === "/fail") {
            throw new Error("offline");
         }
         return new Response(hostname);
      }).with(
         healthiest(),
         baseUrl("https://a.example"),
         baseUrl("https://b.example"),
      );

      await fetch("/fail");
      now = 100;
      await fetch("/fail");
      expect((await fetch("/1")).body).toBe("a.example");
      expect((await fetch("/2")).body).toBe("a.example");
   });

   it("keeps a newer failure when an earlier request finishes late", async () => {
      const release: (() => void)[] = [];
      const { fetch } = xtraFetch(async (url) => {
         const { hostname, pathname } = new URL(String(url));
         if (pathname === "/slow") {
            await new Promise<void>((resolve) => release.push(resolve));
         }
         return new Response(hostname, {
            status: pathname === "/fail" ? 429 : 200,
         });
      }).with(
         healthiest(),
         baseUrl("https://a.example"),
         baseUrl("https://b.example"),
      );

      const earlier = fetch("/slow");
      await fetch("/1");
      await fetch("/fail");
      release[0]();
      expect((await earlier).body).toBe("a.example");
      expect((await fetch("/2")).body).toBe("b.example");
      expect((await fetch("/3")).body).toBe("b.example");
   });

   it("avoids a failed endpoint until it can recover", async () => {
      let now = 0;
      vi.spyOn(performance, "now").mockImplementation(() => now);
      const { fetch } = xtraFetch(async (url) => {
         const { hostname, pathname } = new URL(String(url));
         return new Response(hostname, {
            status: pathname === "/fail" ? 503 : 200,
         });
      }).with(
         healthiest({ cooldownMs: 100 }),
         baseUrl("https://a.example"),
         baseUrl("https://b.example"),
      );

      expect((await fetch("/fail")).error).toEqual({
         status: 503,
         body: "a.example",
      });
      expect((await fetch("/1")).body).toBe("b.example");
      now = 99;
      expect((await fetch("/2")).body).toBe("b.example");
      now = 100;
      expect((await fetch("/3")).body).toBe("a.example");
      expect((await fetch("/4")).body).toBe("b.example");
   });
});
