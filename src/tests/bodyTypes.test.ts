import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { z } from "zod";
import {
   baseUrl,
   bearer,
   headers,
   type Json,
   jsonRpc,
   method,
   parser,
   race,
   restApi,
   retry,
   roundRobin,
   statusCodes,
   when,
   xtraFetch,
} from "..";
import type { BaseFetch, XtraFetchContext, XtraResponse } from "../types";

const url = "https://api.example.com/";

class XmlDoc {
   constructor(readonly text: string) {}
}

const xml = parser(
   "application/xml",
   async (response) => new XmlDoc(await response.text()),
);

function respond(body: string, type: string, status = 200) {
   return new Response(body, { status, headers: { "content-type": type } });
}

describe("body type", () => {
   it("is Json by default and grows with each parser", async () => {
      const base = xtraFetch(async () => respond("<a/>", "application/xml"));
      const plain = await base.fetch(url);
      expectTypeOf(plain.body).toEqualTypeOf<Json>();
      expect(plain.body).toBe("<a/>");

      const one = await base.with(xml).fetch(url);
      expectTypeOf(one.body).toEqualTypeOf<Json | XmlDoc>();
      expect(one.body).toEqual(new XmlDoc("<a/>"));

      const two = await base
         .with(xml)
         .with(parser("application/x-id", async () => 7n))
         .fetch(url);
      expectTypeOf(two.body).toEqualTypeOf<Json | XmlDoc | bigint>();
      expect(two.body).toEqual(new XmlDoc("<a/>"));
   });

   it("survives middleware, sagas and client generators", async () => {
      const { fetch } = xtraFetch(async () =>
         respond("<a/>", "application/xml"),
      )
         .with(xml)
         .with(headers({}), retry())
         .with(when(method("GET"), statusCodes(410), headers({})))
         .with(statusCodes(404))
         .with(
            roundRobin(),
            baseUrl(
               "https://a.example",
               bearer(() => "a"),
            ),
         )
         .with(restApi({}))
         .with(jsonRpc({}));

      const result = await fetch("/");
      expectTypeOf(result.body).toEqualTypeOf<Json | XmlDoc>();
      expect(result.body).toEqual(new XmlDoc("<a/>"));
   });

   it("follows a middleware that replaces the type", async () => {
      const { fetch } = xtraFetch(async () => new Response("abc")).with(
         async (ctx: XtraFetchContext<XtraResponse<Json>>) => {
            const result = await ctx.next();
            return result.success
               ? { ...result, body: String(result.body).length }
               : result;
         },
      );

      const result = await fetch(url);
      expectTypeOf(result.body).toEqualTypeOf<number | null>();
      expect(result.body).toBe(3);
   });

   it("treats an undefined __createClient as plain middleware", async () => {
      const plain = Object.assign(<T>(ctx: XtraFetchContext<T>) => ctx.next(), {
         __createClient: undefined,
      });
      const { fetch } = xtraFetch(async () => new Response("ok"))
         .with(plain)
         .with(when<XtraResponse<Json>>(method("GET"), plain))
         .with(roundRobin(), plain);

      expect((await fetch(url)).body).toBe("ok");
      expect((await fetch("/relative")).body).toBe("ok");
   });

   it("applies the request changes of a client generator", async () => {
      const send = vi.fn<typeof globalThis.fetch>(
         async () => new Response("ok"),
      );
      const tagged = Object.assign(
         <T extends XtraResponse>(ctx: XtraFetchContext<T>) => {
            ctx.headers = { ...ctx.headers, "x-tag": "1" };
            return ctx.next();
         },
         {
            __createClient: (fetch: BaseFetch<XtraResponse>) => ({
               ping: () => fetch(url),
            }),
         },
      );
      const { fetch, client } = xtraFetch(send).with(tagged);

      await client.ping();
      await fetch(url);
      for (const [, options] of send.mock.calls) {
         expect(options?.headers).toMatchObject({ "x-tag": "1" });
      }
      expect(send).toHaveBeenCalledTimes(2);
   });

   it("keeps parsed values apart when requests race", async () => {
      const { fetch } = xtraFetch(async (input) => {
         if (String(input).includes("slow")) {
            await new Promise((resolve) => setTimeout(resolve, 5));
         }
         return respond(String(input), "application/xml");
      })
         .with(
            race(),
            baseUrl("https://slow.example"),
            baseUrl("https://fast.example"),
         )
         .with(xml);

      const result = await fetch("/");
      expect(result.body).toEqual(new XmlDoc("https://fast.example/"));
   });

   it("keeps the parsed value of a result that an inner middleware caches", async () => {
      const send = vi.fn(async () => respond("<a/>", "application/xml"));
      let cached: XtraResponse<Json> | undefined;
      const { fetch } = xtraFetch(send)
         .with(async (ctx: XtraFetchContext<XtraResponse<Json>>) => {
            cached ??= await ctx.next();
            return cached;
         })
         .with(xml);

      await fetch(url);
      expect((await fetch(url)).body).toEqual(new XmlDoc("<a/>"));
      expect(send).toHaveBeenCalledTimes(1);
   });

   it("does not reuse a parsed value after an inner retry", async () => {
      const send = vi
         .fn<typeof globalThis.fetch>()
         .mockResolvedValueOnce(respond("<a/>", "application/xml"))
         .mockResolvedValueOnce(respond('"gone"', "application/json", 410));
      const { fetch } = xtraFetch(send)
         .with(statusCodes(410))
         .with(retry({ maxRetries: 1, delay: 0, shouldRetry: () => true }))
         .with(xml);

      expect((await fetch(url)).body).toBe("gone");
   });
});

describe("fetch schema", () => {
   const User = z.object({ id: z.coerce.number() });

   it("proves the body type after parsing and hides the option", async () => {
      const send = vi.fn<typeof globalThis.fetch>(async () =>
         respond("7", "application/xml"),
      );
      const { fetch } = xtraFetch(send).with(
         parser("application/xml", async (response) => ({
            id: await response.text(),
         })),
      );

      const result = await fetch(url, { schema: User, cache: "reload" });
      expectTypeOf(result.body).toEqualTypeOf<{ id: number } | null>();
      expect(result).toMatchObject({ success: true, body: { id: 7 } });
      expect(send.mock.calls[0][1]).toMatchObject({ cache: "reload" });
      expect(send.mock.calls[0][1]).not.toHaveProperty("schema");

      const options = { schema: User };
      expectTypeOf(await fetch(url, options)).toEqualTypeOf(result);
   });

   it("returns a validation error without a retry", async () => {
      const send = vi.fn(async () => Response.json({ id: "x" }));
      const { fetch } = xtraFetch(send).with(
         retry({ delay: 0, shouldRetry: (result) => result === undefined }),
      );

      expect(await fetch(url, { schema: User })).toMatchObject({
         success: false,
         error: { type: "validation" },
         body: null,
      });
      expect(send).toHaveBeenCalledTimes(1);
   });

   it("passes HTTP errors through", async () => {
      const { fetch } = xtraFetch(async () =>
         Response.json("no", { status: 404 }),
      );

      expect((await fetch(url, { schema: User })).error).toEqual({
         status: 404,
         body: "no",
      });
   });
});
