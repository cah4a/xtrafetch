import { describe, expect, it } from "vitest";
import {
   baseUrl,
   bearer,
   exponentialBackoff,
   headers,
   method,
   parser,
   prefix,
   roundRobin,
   server,
   when,
   xtraFetch,
} from "..";

describe("when", () => {
   it("runs a matching group in order and skips the whole group on a miss", async () => {
      const { fetch } = xtraFetch(async (_, options) => {
         const sent = new Headers(options?.headers);
         return new Response(`${sent.get("x-tenant")} ${sent.get("x-role")}`);
      })
         .with(
            when(
               ({ method, headers }) =>
                  method === "GET" && headers["x-tenant"] === "a",
               headers({ "x-role": "user" }),
               (ctx) => {
                  ctx.headers["x-role"] += ",admin";
                  return ctx.next();
               },
            ),
         )
         .with(headers({ "x-tenant": "a" }));

      expect((await fetch("/users")).body).toBe("a user,admin");
      expect((await fetch("/users", { method: "POST" })).body).toBe("a null");
   });

   it("keeps the parsed response type when a match returns a cached value", async () => {
      const requests: string[] = [];
      const { fetch } = xtraFetch(async (url) => {
         requests.push(String(url));
         return new Response("42");
      })
         .with(
            parser("text/plain", async (response) =>
               Number(await response.text()),
            ),
         )
         .with(
            when(prefix("/cached/"), () => ({
               success: true,
               error: null,
               body: 7,
            })),
         );

      const cached: number | null = (await fetch("/cached/item")).body;
      const fresh: number | null = (await fetch("/item")).body;
      expect(cached).toBe(7);
      expect(fresh).toBe(42);
      expect(requests).toEqual(["/item"]);
   });

   it("retries selected methods only on the configured saga branch", async () => {
      const attempts: string[] = [];
      const { fetch } = xtraFetch(async (url, options) => {
         attempts.push(`${options?.method} ${url}`);
         return new Response(null, { status: 503 });
      }).with(
         roundRobin(),
         baseUrl(
            "https://a.example",
            when(
               method("get", "HEAD"),
               exponentialBackoff({ maxRetries: 1, initialDelay: 0 }),
            ),
         ),
         baseUrl("https://b.example"),
      );

      await fetch("/1");
      await fetch("/2");
      await fetch("/3", { method: "POST" });
      await fetch("/4");
      await fetch("/5", { method: "head" });
      expect(attempts).toEqual([
         "GET https://a.example/1",
         "GET https://a.example/1",
         "GET https://b.example/2",
         "POST https://a.example/3",
         "GET https://b.example/4",
         "head https://a.example/5",
         "head https://a.example/5",
      ]);
   });

   it("matches path prefixes on relative and absolute URLs without the query or fragment", async () => {
      const { fetch } = xtraFetch(async (_, options) => {
         return new Response(new Headers(options?.headers).get("x-section"));
      }).with(
         when(prefix("/admin/", "staff/"), headers({ "x-section": "team" })),
      );

      expect((await fetch("admin/users")).body).toBe("team");
      expect((await fetch("/staff/1?sort=asc")).body).toBe("team");
      expect((await fetch("https://a.example/admin/1")).body).toBe("team");
      expect((await fetch("https:a.example/admin/1")).body).toBe("team");
      expect((await fetch("/public?next=/admin/")).body).toBe("");
      expect((await fetch("/staff#details")).body).toBe("");
      expect((await fetch("/administrator")).body).toBe("");
      expect((await fetch("https://[invalid/admin/1")).body).toBe("");
   });

   it("matches the current origin after baseUrl and keeps credentials off other origins", async () => {
      const trusted = server(
         "https://api.example/v1",
         "http://mirror.example:8080",
      );
      const { fetch } = xtraFetch(async (_, options) => {
         const sent = new Headers(options?.headers);
         return new Response(
            `${sent.get("x-absolute")} ${sent.get("authorization")}`,
         );
      })
         .with(
            baseUrl(
               "https://api.example",
               when(
                  trusted,
                  bearer(() => "key"),
               ),
            ),
         )
         .with(when(trusted, headers({ "x-absolute": "yes" })));

      expect((await fetch("/items")).body).toBe("null Bearer key");
      expect((await fetch("https://API.example:443/items")).body).toBe(
         "yes Bearer key",
      );
      expect((await fetch("http://mirror.example:8080")).body).toBe(
         "yes Bearer key",
      );
      for (const url of [
         "http://api.example",
         "https://api.example:8080",
         "https://api.example.other",
         "https://api.example@other.example",
         "https://[invalid",
      ]) {
         expect((await fetch(url)).body).toBe("null null");
      }
   });

   it("rejects server rules without an absolute HTTP or HTTPS URL", () => {
      expect(() => server("/api")).toThrow(TypeError);
      expect(() => server("blob:https://api.example/file")).toThrow(TypeError);
   });
});
