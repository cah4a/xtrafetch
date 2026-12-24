import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { z } from "zod";
import {
   baseUrl,
   bearer,
   jsonRpc,
   jsonRpcBatch,
   NetworkError,
   restApi,
   roundRobin,
   xtraFetch,
} from "..";

function rpcFetch(...replies: unknown[]) {
   const fetch = vi.fn<typeof globalThis.fetch>();
   for (const reply of replies) {
      fetch.mockResolvedValueOnce(Response.json(reply));
   }
   return fetch;
}

function requestBody([, options]: Parameters<
   typeof globalThis.fetch
>): unknown {
   return JSON.parse(String(options?.body));
}

describe("JSON-RPC calls", () => {
   it("keeps REST and RPC paths separate on the same client", async () => {
      const fetch = rpcFetch("42", {
         jsonrpc: "2.0",
         id: "req-1",
         result: "42",
      });
      const schema = z.string().transform(Number);
      const { client } = xtraFetch(fetch)
         .with(baseUrl("https://api.example.com/v1"))
         .with(
            restApi(
               {
                  user: (id) => ({
                     method: "GET",
                     path: `users/${id}`,
                     schema,
                  }),
               },
               { path: "/api/" },
            ),
         )
         .with(
            jsonRpc(
               {
                  lookup: (id) => ({
                     method: "users.get",
                     params: [id],
                     schema,
                  }),
               },
               { path: "/rpc", id: () => "req-1" },
            ),
         );

      expectTypeOf(client.user).parameters.toEqualTypeOf<[unknown]>();
      expectTypeOf(client.lookup).parameters.toEqualTypeOf<[unknown]>();
      const user = await client.user(42);
      const lookup = await client.lookup(42);
      expectTypeOf(user.body).toEqualTypeOf<number | null>();
      expectTypeOf(lookup.body).toEqualTypeOf<number | null>();
      expect([user.body, lookup.body]).toEqual([42, 42]);
      expect(fetch.mock.calls.map(([url]) => url)).toEqual([
         "https://api.example.com/v1/api/users/42",
         "https://api.example.com/v1/rpc",
      ]);
   });

   it("shares the response with an observer added during request preparation", async () => {
      const fetch = rpcFetch({ jsonrpc: "2.0", id: 1, result: "pong" });
      let observed: PromiseLike<unknown> | undefined;
      let preparations = 0;
      const { client } = xtraFetch(fetch).with(
         jsonRpc({
            ping() {
               preparations++;
               if (preparations === 1) {
                  observed = call.then((response) => response);
               }
               return { method: "ping" };
            },
         }),
      );
      const call = client.ping();
      const response = await call;

      expect(await observed).toBe(response);
      expect(fetch).toHaveBeenCalledTimes(1);
   });

   it("preserves a server error when it could not read the request ID", async () => {
      const error = { code: -32700, message: "Parse error" };
      const { client } = xtraFetch(async () =>
         Response.json({ jsonrpc: "2.0", id: null, error }),
      ).with(jsonRpc({ ping: () => ({ method: "ping" }) }));
      expect(await client.ping()).toMatchObject({
         success: false,
         body: null,
         error: { type: "jsonrpc", ...error },
      });
   });

   it.each([
      { jsonrpc: "1.0", id: 1, result: "value" },
      { jsonrpc: "2.0", id: "1", result: "value" },
      { jsonrpc: "2.0", id: 1, error: { code: 1.5, message: "bad code" } },
      { jsonrpc: "2.0", id: 1, error: { code: 1, message: "bad" }, result: 1 },
      { jsonrpc: "2.0", id: 1 },
   ])("rejects malformed or mismatched replies %j", async (reply) => {
      const { client } = xtraFetch(async () => Response.json(reply)).with(
         jsonRpc({ ping: () => ({ method: "ping" }) }),
      );
      const result = await client.ping();
      expect(result.error).toBeInstanceOf(Error);
      expect(result.body).toBeNull();
   });

   it("returns JSON-RPC errors with the server data and custom string ID", async () => {
      const error = {
         code: -32602,
         message: "Invalid params",
         data: { field: "id" },
      };
      const fetch = rpcFetch({ jsonrpc: "2.0", id: "request-1", error });
      const { client } = xtraFetch(fetch)
         .with(baseUrl("https://api.example.com/rpc"))
         .with(
            jsonRpc(
               {
                  getUser: (id: number) => ({
                     method: "user.get",
                     params: [id],
                     schema: z.string(),
                  }),
               },
               { id: () => "request-1" },
            ),
         );

      const result = await client.getUser(42);
      expect(result).toMatchObject({
         success: false,
         body: null,
         error: { type: "jsonrpc", ...error },
      });
      expect(fetch.mock.calls[0][0]).toBe("https://api.example.com/rpc");
      expect(requestBody(fetch.mock.calls[0])).toEqual({
         jsonrpc: "2.0",
         method: "user.get",
         params: [42],
         id: "request-1",
      });
   });

   it("infers function arguments and sends array, object or omitted params", async () => {
      const fetch = rpcFetch(
         { jsonrpc: "2.0", id: 1, result: "John" },
         { jsonrpc: "2.0", id: 2, result: ["John"] },
         { jsonrpc: "2.0", id: 3, result: 0 },
         { jsonrpc: "2.0", id: 4, result: "hello" },
      );
      const { client } = xtraFetch(fetch).with(
         jsonRpc({
            getUser(id: string) {
               return {
                  method: "user.get",
                  params: [Number(id)],
                  schema: z.string(),
               };
            },
            findUsers: ({ query }: { query: string }) => ({
               method: "user.search",
               params: { query: query.trim() },
               schema: z.array(z.string()),
            }),
            echo: (value) => ({
               method: "echo",
               params: [value],
               schema: z.string(),
            }),
            getVersion: () => ({ method: "system.version" }),
         }),
      );

      expectTypeOf(client.getUser).parameters.toEqualTypeOf<[string]>();
      expectTypeOf(client.findUsers).parameters.toEqualTypeOf<
         [{ query: string }]
      >();
      expectTypeOf(client.getVersion).parameters.toEqualTypeOf<[]>();
      expectTypeOf(client.echo).parameters.toEqualTypeOf<[unknown]>();
      const user = await client.getUser("42");
      const users = await client.findUsers({ query: " John " });
      const version = await client.getVersion();
      const echo = await client.echo("hello");
      expectTypeOf(user.body).toEqualTypeOf<string | null>();
      expectTypeOf(users.body).toEqualTypeOf<string[] | null>();
      expectTypeOf(version.body).toBeUnknown();
      expectTypeOf(echo.body).toEqualTypeOf<string | null>();
      expect([user.body, users.body, version.body, echo.body]).toEqual([
         "John",
         ["John"],
         0,
         "hello",
      ]);
      expect(fetch.mock.calls.map(requestBody)).toEqual([
         { jsonrpc: "2.0", method: "user.get", params: [42], id: 1 },
         {
            jsonrpc: "2.0",
            method: "user.search",
            params: { query: "John" },
            id: 2,
         },
         { jsonrpc: "2.0", method: "system.version", id: 3 },
         { jsonrpc: "2.0", method: "echo", params: ["hello"], id: 4 },
      ]);
   });

   it("runs a typed function call through the middleware once, on demand", async () => {
      const fetch = rpcFetch({ jsonrpc: "2.0", id: 1, result: "42" });
      const methods = {
         search: (query: string, limit = 10) => ({
            method: "user.search",
            params: { query, limit },
            schema: z.string().transform(Number),
         }),
      };
      const { client } = xtraFetch(fetch)
         .with(
            baseUrl("https://api.example.com"),
            bearer(() => "token"),
         )
         .with(jsonRpc(methods, { path: "/rpc" }));

      expectTypeOf(client.search).parameters.toEqualTypeOf<[string, number?]>();
      const call = client.search("John");
      expect(fetch).not.toHaveBeenCalled();
      const first = await call;
      expectTypeOf(first.body).toEqualTypeOf<number | null>();
      expect(first).toMatchObject({ success: true, body: 42, error: null });
      expect(await call.then((result) => result)).toBe(first);
      expect(fetch).toHaveBeenCalledTimes(1);
      const [url, options] = fetch.mock.calls[0];
      expect(url).toBe("https://api.example.com/rpc");
      expect(options).toMatchObject({
         method: "POST",
         headers: {
            authorization: "Bearer token",
            "content-type": "application/json",
         },
      });
      expect(requestBody(fetch.mock.calls[0])).toEqual({
         jsonrpc: "2.0",
         method: "user.search",
         params: { query: "John", limit: 10 },
         id: 1,
      });
   });
});

describe("automatic JSON-RPC batches", () => {
   it.each([
      { window: -1, maxSize: 2 },
      { window: Number.NaN, maxSize: 2 },
      { window: 0, maxSize: 0 },
      { window: 10, maxSize: 1.5 },
   ])("rejects invalid queue limits %j at setup", (autoBatch) => {
      expect(() => jsonRpc({}, { autoBatch })).toThrow(RangeError);
   });

   it("flushes on size or the first pending call's deadline and bypasses the queue for explicit batches", async () => {
      vi.useFakeTimers();
      try {
         const fetch = rpcFetch(
            [
               { jsonrpc: "2.0", id: 1, result: 1 },
               { jsonrpc: "2.0", id: 2, result: 2 },
            ],
            [{ jsonrpc: "2.0", id: 3, result: 3 }],
            [{ jsonrpc: "2.0", id: 4, result: 4 }],
         );
         const { client } = xtraFetch(fetch).with(
            jsonRpc(
               { ping: () => ({ method: "ping" }) },
               { autoBatch: { window: 10, maxSize: 2 } },
            ),
         );

         const first = Promise.resolve(client.ping());
         await vi.advanceTimersByTimeAsync(6);
         expect(fetch).not.toHaveBeenCalled();

         const next = Promise.all([client.ping(), client.ping()]);
         await vi.advanceTimersByTimeAsync(0);
         expect(fetch).toHaveBeenCalledTimes(1);

         const [manual] = await jsonRpcBatch([client.ping()]);
         expect(manual.body).toBe(3);

         await vi.advanceTimersByTimeAsync(9);
         expect(fetch).toHaveBeenCalledTimes(2);
         await vi.advanceTimersByTimeAsync(1);
         expect(fetch).toHaveBeenCalledTimes(3);

         expect((await first).body).toBe(1);
         expect((await next).map(({ body }) => body)).toEqual([2, 4]);
      } finally {
         vi.useRealTimers();
      }
   });

   it("coalesces each microtask group into a single routed batch", async () => {
      const fetch = rpcFetch(
         [
            { jsonrpc: "2.0", id: 2, result: 2 },
            { jsonrpc: "2.0", id: 1, result: 1 },
         ],
         [{ jsonrpc: "2.0", id: 3, result: 3 }],
      );
      const { client } = xtraFetch(fetch)
         .with(
            roundRobin(),
            baseUrl("https://a.example.com"),
            baseUrl("https://b.example.com"),
         )
         .with(
            jsonRpc(
               { ping: () => ({ method: "ping", schema: z.number() }) },
               { path: "/rpc", autoBatch: { window: 0, maxSize: 50 } },
            ),
         );

      const first = client.ping();
      const pair = Promise.all([first, client.ping(), first]);
      await Promise.resolve();
      const third = client.ping();
      const replies = await Promise.all([pair, third]);
      expect(replies[0].map(({ body }) => body)).toEqual([1, 2, 1]);
      expect(replies[1].body).toBe(3);
      expect(fetch.mock.calls.map(([url]) => url)).toEqual([
         "https://a.example.com/rpc",
         "https://b.example.com/rpc",
      ]);
      expect(requestBody(fetch.mock.calls[1])).toEqual([
         { jsonrpc: "2.0", id: 3, method: "ping" },
      ]);
   });
});

describe("JSON-RPC batches", () => {
   it("shares an in-flight call across batches and a direct await", async () => {
      const fetch = rpcFetch([{ jsonrpc: "2.0", id: 1, result: "pong" }]);
      const { client } = xtraFetch(fetch).with(
         jsonRpc({ ping: () => ({ method: "ping" }) }),
      );
      const call = client.ping();

      const [[first, duplicate], [second], direct] = await Promise.all([
         jsonRpcBatch([call, call]),
         jsonRpcBatch([call]),
         call,
      ]);

      expect(first).toMatchObject({ success: true, body: "pong", error: null });
      expect(duplicate).toBe(first);
      expect(second).toBe(first);
      expect(direct).toBe(first);
      expect(fetch.mock.calls.map(requestBody)).toEqual([
         [{ jsonrpc: "2.0", id: 1, method: "ping" }],
      ]);
   });

   it("skips an unserializable call without losing valid siblings", async () => {
      const fetch = rpcFetch([{ jsonrpc: "2.0", id: 1, result: true }]);
      const { client } = xtraFetch(fetch).with(
         jsonRpc({
            echo: (value: unknown) => ({ method: "echo", params: [value] }),
         }),
      );
      const [good, bad] = await jsonRpcBatch([
         client.echo(true),
         client.echo(1n),
      ]);
      expect(good).toMatchObject({ success: true, body: true, error: null });
      expect(bad.error).toBeInstanceOf(TypeError);
      expect(requestBody(fetch.mock.calls[0])).toEqual([
         { jsonrpc: "2.0", id: 1, method: "echo", params: [true] },
      ]);
   });

   it("rejects duplicate IDs before sending a batch", async () => {
      const fetch = vi.fn<typeof globalThis.fetch>();
      const { client } = xtraFetch(fetch).with(
         jsonRpc({ ping: () => ({ method: "ping" }) }, { id: () => 0 }),
      );

      const [first, second] = await jsonRpcBatch([
         client.ping(),
         client.ping(),
      ]);
      expect(first.error).toBeInstanceOf(Error);
      expect(second.error).toBe(first.error);
      expect(fetch).not.toHaveBeenCalled();
   });

   it("isolates method, schema and server errors in the same batch", async () => {
      const fetch = rpcFetch([
         { jsonrpc: "2.0", id: 3, result: "ok" },
         { jsonrpc: "2.0", id: 1, result: 123 },
         {
            jsonrpc: "2.0",
            id: 2,
            error: { code: -32601, message: "Unknown method" },
         },
      ]);
      const { client } = xtraFetch(fetch).with(
         jsonRpc({
            find: (id: number) => ({
               method: "find",
               params: { id },
               schema: z.string(),
            }),
            broken: () => {
               throw new Error("Cannot build params");
            },
         }),
      );

      const invalid = await client.broken();
      expect(invalid.error).toEqual(new Error("Cannot build params"));
      expect(fetch).not.toHaveBeenCalled();
      const [broken, badResult, missing, good] = await jsonRpcBatch([
         client.broken(),
         client.find(1),
         client.find(2),
         client.find(3),
      ]);
      expect(broken.error).toEqual(new Error("Cannot build params"));
      expect(badResult.error).toMatchObject({ type: "validation" });
      expect(missing.error).toEqual({
         type: "jsonrpc",
         code: -32601,
         message: "Unknown method",
      });
      expect(good).toMatchObject({ success: true, body: "ok", error: null });
      expect(requestBody(fetch.mock.calls[0])).toHaveLength(3);
   });

   it("keeps missing and duplicate IDs from overwriting sibling results", async () => {
      const { client } = xtraFetch(async () =>
         Response.json([
            { jsonrpc: "2.0", id: 1, result: "first" },
            { jsonrpc: "2.0", id: 1, result: "duplicate" },
            { jsonrpc: "2.0", id: 3, result: null },
            { jsonrpc: "2.0", id: 99, result: "unrelated" },
         ]),
      ).with(jsonRpc({ ping: () => ({ method: "ping" }) }));

      const [duplicate, missing, valid] = await jsonRpcBatch([
         client.ping(),
         client.ping(),
         client.ping(),
      ]);
      expect(duplicate.error).toBeInstanceOf(Error);
      expect(missing.error).toBeInstanceOf(Error);
      expect(valid).toMatchObject({ success: true, body: null, error: null });
   });

   it("shares transport and whole-batch failures across all sent calls", async () => {
      const rpcError = { code: -32600, message: "Invalid request" };
      const offline = new Error("Offline");
      const fetch = vi
         .fn<typeof globalThis.fetch>()
         .mockRejectedValueOnce(offline)
         .mockResolvedValueOnce(
            Response.json({ reason: "missing" }, { status: 404 }),
         )
         .mockResolvedValueOnce(
            Response.json({ jsonrpc: "2.0", id: null, error: rpcError }),
         )
         .mockResolvedValueOnce(
            Response.json({ jsonrpc: "2.0", id: 7, result: 1 }),
         )
         .mockResolvedValueOnce(Response.json([]));
      const { client } = xtraFetch(fetch).with(
         jsonRpc({ ping: () => ({ method: "ping" }) }),
      );
      const send = () => jsonRpcBatch([client.ping(), client.ping()]);
      for (const expected of [
         new NetworkError(offline),
         { status: 404, body: { reason: "missing" } },
         { type: "jsonrpc", ...rpcError },
      ]) {
         const [first, second] = await send();
         expect(first).toMatchObject({
            success: false,
            body: null,
            error: expected,
         });
         expect(second.error).toBe(first.error);
      }
      for (const [first, second] of [await send(), await send()]) {
         expect(first.error).toBeInstanceOf(Error);
         expect(second.error).toBe(first.error);
      }
   });

   it("rejects a mix of registrations before sending or consuming either call", async () => {
      const rpc = jsonRpc({ ping: () => ({ method: "ping" }) });
      const fetch = vi
         .fn<typeof globalThis.fetch>()
         .mockImplementation(async () =>
            Response.json({ jsonrpc: "2.0", id: 1, result: true }),
         );
      const a = xtraFetch(fetch)
         .with(baseUrl("https://a.example.com"))
         .with(rpc);
      const b = xtraFetch(fetch)
         .with(baseUrl("https://b.example.com"))
         .with(rpc);
      const first = a.client.ping();
      const second = b.client.ping();

      await expect(jsonRpcBatch([first, second])).rejects.toThrow(TypeError);
      expect(fetch).not.toHaveBeenCalled();
      expect(await Promise.all([first, second])).toMatchObject([
         { success: true, body: true, error: null },
         { success: true, body: true, error: null },
      ]);
      expect(fetch.mock.calls.map(([url]) => url)).toEqual([
         "https://a.example.com",
         "https://b.example.com",
      ]);
   });

   it("matches out-of-order replies by ID and preserves tuple types and call order", async () => {
      const fetch = rpcFetch([
         { jsonrpc: "2.0", id: "1", result: "2" },
         { jsonrpc: "2.0", id: 1, result: { name: "John" } },
      ]);
      let id = 0;
      const { client } = xtraFetch(fetch).with(
         jsonRpc(
            {
               user: (userId: number) => ({
                  method: "user.get",
                  params: [userId],
                  schema: z.object({ name: z.string() }),
               }),
               version: () => ({
                  method: "version",
                  schema: z.string().transform(Number),
               }),
            },
            { id: () => (++id === 1 ? 1 : "1") },
         ),
      );

      const call = client.user(42);
      const [user, version] = await jsonRpcBatch([call, client.version()]);
      expectTypeOf(user.body).toEqualTypeOf<{ name: string } | null>();
      expectTypeOf(version.body).toEqualTypeOf<number | null>();
      expect(user).toMatchObject({
         success: true,
         body: { name: "John" },
         error: null,
      });
      expect(version).toMatchObject({ success: true, body: 2, error: null });
      expect(await call).toBe(user);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(requestBody(fetch.mock.calls[0])).toEqual([
         { jsonrpc: "2.0", id: 1, method: "user.get", params: [42] },
         { jsonrpc: "2.0", id: "1", method: "version" },
      ]);
   });
});
