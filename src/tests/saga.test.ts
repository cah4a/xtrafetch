import { describe, expect, it } from "vitest";
import {
   baseUrl,
   bearer,
   exponentialBackoff,
   headers,
   leastBusy,
   parser,
   restApi,
   roundRobin,
   type Saga,
   xtraFetch,
} from "..";

describe("saga composition", () => {
   it("keeps relative paths on the selected endpoint", async () => {
      const { fetch } = xtraFetch(
         async (url) => new Response(String(url)),
      ).with(
         roundRobin(),
         baseUrl("https://a.example"),
         baseUrl("https://b.example/api/"),
      );

      expect((await fetch("items")).body).toBe("https://a.example/items");
      expect((await fetch("/users")).body).toBe("https://b.example/api/users");
      expect((await fetch("http-status")).body).toBe(
         "https://a.example/http-status",
      );
   });

   it("keeps endpoint credentials and rotation off absolute requests", async () => {
      const a = baseUrl(
         "https://a.example",
         bearer(() => "a"),
      );
      const b = baseUrl(
         "https://b.example",
         bearer(() => "b"),
      );
      const { fetch } = xtraFetch(async (url, options) => {
         const auth = new Headers(options?.headers).get("authorization");
         return new Response(`${url} ${auth}`);
      }).with(roundRobin(), a, b);

      expect((await fetch("https://other.example/x")).body).toBe(
         "https://other.example/x null",
      );
      expect((await fetch("https:other.example/x")).body).toBe(
         "https:other.example/x null",
      );
      expect((await fetch("/y")).body).toBe("https://a.example/y Bearer a");
   });

   it("skips endpoint credentials for an absolute URL sent by a saga", async () => {
      const probe: Saga = {
         createFetch([send]) {
            return () => send("https://other.example/health");
         },
      };
      const { fetch } = xtraFetch(async (url, options) => {
         const sent = new Headers(options?.headers);
         return new Response(
            `${url} ${sent.get("x-common")} ${sent.get("authorization")}`,
         );
      })
         .with(headers({ "x-common": "yes" }))
         .with(
            probe,
            baseUrl(
               "https://a.example",
               bearer(() => "a"),
            ),
         );

      expect((await fetch("/probe")).body).toBe(
         "https://other.example/health yes null",
      );
   });

   it("rejects the fetch promise when a custom saga throws", async () => {
      const failure = new Error("No endpoint available");
      const unavailable: Saga = {
         createFetch() {
            return () => {
               throw failure;
            };
         },
      };
      const { fetch } = xtraFetch().with(
         unavailable,
         baseUrl("https://a.example"),
      );

      await expect(fetch("/items")).rejects.toBe(failure);
   });

   it("lets a saga issue a separate fetch through the underlying chain", async () => {
      const probe: Saga = {
         createFetch([send]) {
            return async (url, options) => {
               await send("/probe", { cache: "no-store" });
               return send(url, options);
            };
         },
      };
      const requests: unknown[] = [];
      const { fetch } = xtraFetch(async (url, options) => {
         const sent = new Headers(options?.headers);
         requests.push([
            url,
            options?.method,
            options?.body,
            sent.get("x-common"),
            sent.get("x-outer"),
            options?.cache,
         ]);
         return new Response("answer", {
            headers: { "content-type": "text/plain" },
         });
      })
         .with(headers({ "x-common": "yes" }))
         .with(probe, baseUrl("https://a.example"))
         .with(
            parser(
               "text/plain",
               async (response) => (await response.text()).length,
            ),
         )
         .with(headers({ "x-outer": "yes" }), exponentialBackoff());

      const result = await fetch("/items", {
         method: "POST",
         body: "data",
         cache: "reload",
      });
      const length: number | null = result.body;
      expect(length).toBe(6);
      expect(requests).toEqual([
         ["https://a.example/probe", "GET", undefined, "yes", null, "no-store"],
         ["https://a.example/items", "POST", "data", "yes", "yes", "reload"],
      ]);
   });

   it("shares rotation with REST methods but isolates separate registrations", async () => {
      const saga = roundRobin();
      const base = xtraFetch(async (url) => new Response(String(url)));
      const create = () =>
         base.with(
            saga,
            baseUrl("https://a.example"),
            baseUrl("https://b.example"),
         );
      const routed = create();
      const { client } = routed.with(
         restApi({
            item: (id: number) => ({ method: "GET", path: `/items/${id}` }),
         }),
      );

      expect((await client.item(1)).body).toBe("https://a.example/items/1");
      expect((await create().fetch("/2")).body).toBe("https://a.example/2");
      expect((await routed.fetch("/3")).body).toBe("https://b.example/3");
   });

   it("keeps parsers local to the selected branch", async () => {
      const { fetch } = xtraFetch(async () => new Response("fallback"))
         .with(
            roundRobin(),
            baseUrl(
               "https://a.example",
               (ctx) => ctx.next(async () => ({ handled: true, value: "a" })),
               (ctx) => ctx.next(async () => ({ handled: false })),
            ),
            baseUrl("https://b.example"),
         )
         .with(parser("text/plain", () => "shared"));

      expect((await fetch("/1")).body).toBe("a");
      expect((await fetch("/2")).body).toBe("shared");
   });

   it("starts each outer retry with the original URL and headers", async () => {
      const requests: unknown[] = [];
      const { fetch } = xtraFetch(async (url, options) => {
         const sent = new Headers(options?.headers);
         requests.push([url, sent.get("authorization"), sent.get("x-a")]);
         return new Response("ok", {
            status: requests.length === 1 ? 503 : 200,
         });
      })
         .with(
            roundRobin(),
            baseUrl(
               "https://a.example",
               bearer(() => "a"),
               headers({ "x-a": "1" }),
            ),
            baseUrl(
               "https://b.example",
               bearer(() => "b"),
            ),
         )
         .with(exponentialBackoff({ maxRetries: 1, initialDelay: 0 }));

      expect((await fetch("/items")).body).toBe("ok");
      expect(requests).toEqual([
         ["https://a.example/items", "Bearer a", "1"],
         ["https://b.example/items", "Bearer b", null],
      ]);
   });

   it("stops a pending retry before selecting the next endpoint", async () => {
      const controller = new AbortController();
      const routed = xtraFetch(
         async (url) => new Response(String(url), { status: 503 }),
      ).with(
         roundRobin(),
         baseUrl("https://a.example"),
         baseUrl("https://b.example"),
      );
      const { fetch } = routed.with(
         exponentialBackoff({
            maxRetries: 1,
            initialDelay: 10,
            shouldRetry: () => {
               queueMicrotask(() => controller.abort());
               return true;
            },
         }),
      );

      const result = await fetch("/items", { signal: controller.signal });
      expect(result.error).toEqual({
         status: 503,
         body: "https://a.example/items",
      });
   });

   it("reruns authentication on the same branch for inner retries", async () => {
      let token = 0;
      const requests: string[] = [];
      const { fetch } = xtraFetch(async (url, options) => {
         const auth = new Headers(options?.headers).get("authorization");
         requests.push(`${url} ${auth}`);
         return new Response("ok", {
            status: requests.length === 1 ? 503 : 200,
         });
      }).with(
         roundRobin(),
         baseUrl(
            "https://a.example",
            exponentialBackoff({ maxRetries: 1, initialDelay: 0 }),
            bearer(() => String(++token)),
         ),
         baseUrl("https://b.example"),
      );

      await fetch("/items");
      await fetch("/next");
      expect(requests).toEqual([
         "https://a.example/items Bearer 1",
         "https://a.example/items Bearer 2",
         "https://b.example/next null",
      ]);
   });
});

describe("roundRobin", () => {
   it("rotates branches in request order before responses settle", async () => {
      const { fetch } = xtraFetch(
         async (url) => new Response(String(url)),
      ).with(
         roundRobin(),
         baseUrl("https://a.example"),
         baseUrl("https://b.example"),
         baseUrl("https://c.example"),
      );

      const results = await Promise.all(
         ["/1", "/2", "/3", "/4"].map((path) => fetch(path)),
      );

      expect(results.map((result) => result.body)).toEqual([
         "https://a.example/1",
         "https://b.example/2",
         "https://c.example/3",
         "https://a.example/4",
      ]);
   });
});

describe("leastBusy", () => {
   it("releases an aborted request without retrying on another branch", async () => {
      const controller = new AbortController();
      const cancelled = new Error("cancelled");
      const { fetch } = xtraFetch(async (url, options) => {
         await Promise.resolve();
         options?.signal?.throwIfAborted();
         return new Response(String(url));
      })
         .with(headers({ "x-common": "yes" }))
         .with(
            leastBusy(),
            baseUrl("https://a.example"),
            baseUrl("https://b.example"),
         )
         .with(exponentialBackoff({ maxRetries: 1, initialDelay: 0 }));

      const pending = fetch("/1", { signal: controller.signal });
      controller.abort(cancelled);
      expect((await pending).error).toBe(cancelled);
      expect((await fetch("/2")).body).toBe("https://b.example/2");
      expect((await fetch("/3")).body).toBe("https://a.example/3");
   });

   it("counts overlapping requests and releases them in completion order", async () => {
      const release: (() => void)[] = [];
      const { fetch } = xtraFetch(async (input) => {
         const url = new URL(String(input));
         if (url.pathname === "/hold") {
            await new Promise<void>((resolve) => release.push(resolve));
         }
         return new Response(url.hostname);
      }).with(
         leastBusy(),
         baseUrl("https://a.example"),
         baseUrl("https://b.example"),
      );

      const first = fetch("/hold");
      const second = fetch("/hold");
      const third = fetch("/hold");
      release[1]();
      expect((await second).body).toBe("b.example");

      const fast = await Promise.all([fetch("/4"), fetch("/5")]);
      expect(fast.map((result) => result.body)).toEqual([
         "b.example",
         "b.example",
      ]);

      release[0]();
      release[2]();
      expect((await first).body).toBe("a.example");
      expect((await third).body).toBe("a.example");
   });

   it("releases a rejected branch and rotates ties between idle branches", async () => {
      const failure = new Error("Token unavailable");
      let attempts = 0;
      const token = () => {
         attempts++;
         if (attempts === 1) {
            throw failure;
         }
         return "ready";
      };
      const { fetch } = xtraFetch(
         async (url) => new Response(String(url)),
      ).with(
         leastBusy(),
         baseUrl("https://a.example", bearer(token)),
         baseUrl("https://b.example"),
      );

      await expect(fetch("/1")).rejects.toBe(failure);
      expect((await fetch("/2")).body).toBe("https://b.example/2");
      expect((await fetch("/3")).body).toBe("https://a.example/3");
   });
});
