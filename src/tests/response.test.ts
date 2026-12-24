import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { z } from "zod";
import {
   type Json,
   jsonRpc,
   jsonRpcBatch,
   parser,
   restApi,
   statusCodes,
   xtraFetch,
} from "..";

const url = "https://api.example.com/";
const json = { "content-type": "application/json" };

describe("empty JSON responses", () => {
   it.each([
      ["HEAD", 200],
      ["DELETE", 204],
   ])("returns a null body for %s %i", async (method, status) => {
      const { fetch } = xtraFetch(
         async () => new Response(null, { status, headers: json }),
      );

      expect(await fetch(url, { method })).toMatchObject({
         success: true,
         body: null,
      });
   });
});

describe("restApi request body", () => {
   it("sends falsy JSON values and omits undefined", async () => {
      const send = vi.fn<typeof globalThis.fetch>(async () =>
         Response.json("ok"),
      );
      const { client } = xtraFetch(send).with(
         restApi({
            set: (body: unknown) => ({ method: "PUT", path: url, body }),
         }),
      );

      for (const value of [0, false, "", null, undefined]) {
         await client.set(value);
      }

      expect(send.mock.calls.map(([, init]) => init?.body)).toEqual([
         "0",
         "false",
         '""',
         "null",
         undefined,
      ]);
   });
});

describe("result.response", () => {
   const respond = (body: unknown, status = 200) =>
      xtraFetch(async () =>
         Response.json(body, { status, headers: { etag: "v1" } }),
      );

   it("exposes status and headers after parsing and validation", async () => {
      const read = (schema: z.ZodType) =>
         respond(7, 201)
            .with(
               restApi({ get: () => ({ method: "GET", path: url, schema }) }),
            )
            .client.get();

      for (const schema of [z.number(), z.string()]) {
         const { response } = await read(schema);
         expect(response?.status).toBe(201);
         expect(response?.headers.get("etag")).toBe("v1");
      }

      const parsed = await respond(7)
         .with(parser("application/json", () => "parsed"))
         .fetch(url);
      expect(parsed.body).toBe("parsed");
      expect(parsed.response?.headers.get("etag")).toBe("v1");
   });

   it("exposes headers of failed and accepted statuses", async () => {
      const failed = await respond("gone", 410).fetch(url);
      expect(failed.success).toBe(false);
      expect(failed.response?.headers.get("etag")).toBe("v1");

      const accepted = await respond("gone", 410)
         .with(statusCodes(410))
         .fetch(url);
      expectTypeOf(accepted.body).toEqualTypeOf<Json>();
      expect(accepted).toMatchObject({ success: true, body: "gone" });
      expect(accepted.response?.status).toBe(410);
   });

   it("is shared by the calls of a JSON-RPC batch", async () => {
      const { client } = respond([
         { jsonrpc: "2.0", id: 1, result: "a" },
         { jsonrpc: "2.0", id: 2, result: "b" },
      ]).with(jsonRpc({ ping: () => ({ method: "ping" }) }));

      const [first, second] = await jsonRpcBatch([
         client.ping(),
         client.ping(),
      ]);
      expect(first.response?.headers.get("etag")).toBe("v1");
      expect(second.response).toBe(first.response);
   });

   it("is absent when the connection fails", async () => {
      const { fetch } = xtraFetch(async () => {
         throw new TypeError("fetch failed");
      });

      expect((await fetch(url)).response).toBeUndefined();
   });
});
