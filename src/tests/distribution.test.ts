import { afterEach, describe, expect, it, vi } from "vitest";
import {
   baseUrl,
   random,
   type Saga,
   sticky,
   weightedLeastBusy,
   weightedRandom,
   weightedRoundRobin,
   xtraFetch,
} from "..";

function endpoints(strategy: Saga) {
   return xtraFetch(
      async (url) => new Response(new URL(String(url)).hostname),
   ).with(strategy, baseUrl("https://a.example"), baseUrl("https://b.example"));
}

afterEach(() => {
   vi.restoreAllMocks();
});

describe("weighted routing", () => {
   it("keeps a 4:1 ratio when weights are very large or small", async () => {
      const large = 3.5e307;
      const small = Number.MIN_VALUE;
      for (const strategy of [
         weightedRoundRobin([4 * large, large]),
         weightedLeastBusy([4 * small, small]),
      ]) {
         const { fetch } = endpoints(strategy);
         const requests = Array.from({ length: 10 }, () => fetch("/items"));
         const responses = await Promise.all(requests);
         expect(responses.filter((r) => r.body === "a.example")).toHaveLength(
            8,
         );
      }
   });

   it("compares in-flight requests per unit of capacity", async () => {
      const { fetch } = endpoints(weightedLeastBusy([3, 1]));
      const requests = Array.from({ length: 4 }, () => fetch("/items"));
      const responses = await Promise.all(requests);
      expect(responses.map((response) => response.body)).toEqual([
         "a.example",
         "b.example",
         "a.example",
         "a.example",
      ]);
   });

   it("selects from weighted intervals and skips branches with zero weight", async () => {
      const { fetch } = endpoints(weightedRandom([3, 1]));
      const draw = vi.spyOn(Math, "random").mockReturnValue(0.74);
      expect((await fetch("/x")).body).toBe("a.example");
      draw.mockReturnValue(0.75);
      expect((await fetch("/x")).body).toBe("b.example");
      draw.mockReturnValue(0);
      const onlyB = endpoints(weightedRandom([0, 1]));
      expect((await onlyB.fetch("/x")).body).toBe("b.example");
   });

   it("rejects missing, invalid or all-zero weights on registration", () => {
      for (const weights of [[1], [-1, 2], [0, 0], [1, NaN], [Infinity, 1]]) {
         for (const policy of [
            weightedRoundRobin,
            weightedRandom,
            weightedLeastBusy,
         ]) {
            expect(() => endpoints(policy(weights))).toThrow(RangeError);
         }
      }
   });

   it("spreads a 2:1 rotation across the cycle before responses settle", async () => {
      const { fetch } = endpoints(weightedRoundRobin([2, 1]));
      const requests = Array.from({ length: 6 }, () => fetch("/items"));
      const responses = await Promise.all(requests);
      expect(responses.map((response) => response.body)).toEqual([
         "a.example",
         "b.example",
         "a.example",
         "a.example",
         "b.example",
         "a.example",
      ]);
   });
});

describe("random", () => {
   it("draws a fresh branch for every request", async () => {
      const { fetch } = endpoints(random());
      const draw = vi.spyOn(Math, "random").mockReturnValue(0.95);
      expect((await fetch("/1")).body).toBe("b.example");
      expect((await fetch("/2")).body).toBe("b.example");
      draw.mockReturnValue(0.1);
      expect((await fetch("/3")).body).toBe("a.example");
   });
});

describe("sticky", () => {
   it("routes the same URL consistently across registrations", async () => {
      const first = endpoints(sticky());
      const second = endpoints(sticky());
      const item = (await first.fetch("/items/1")).body;
      expect((await first.fetch("/items/2")).body).not.toBe(item);
      expect((await second.fetch("/items/1")).body).toBe(item);
   });

   it("can keep all requests from one tenant on the same branch", async () => {
      const { fetch } = endpoints(
         sticky(
            (url, options) => new Headers(options.headers).get("tenant") ?? url,
         ),
      );
      const a = { headers: { tenant: "a" } };
      const b = { headers: { tenant: "b" } };
      const selected = (await fetch("/items", a)).body;
      expect((await fetch("/items", b)).body).not.toBe(selected);
      expect((await fetch("/orders", a)).body).toBe(selected);
   });
});
