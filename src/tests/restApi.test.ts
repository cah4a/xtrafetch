import { FetchMocker, MockServer } from "mentoss";
import { beforeEach, describe, expect, expectTypeOf, it } from "vitest";
import { z } from "zod";
import { baseUrl, restApi, xtraFetch } from "..";

let server: MockServer;
let mocker: FetchMocker;

beforeEach(() => {
   server = new MockServer("https://api.example.com");
   // Add multiple routes for the same endpoint to allow multiple calls in tests
   server.get("/user/1", {
      status: 200,
      body: { id: 1, name: "John" },
   });
   server.get("/user/1", {
      status: 200,
      body: { id: 1, name: "John" },
   });
   server.get("/user/2", {
      status: 200,
      body: { id: "not-a-number", name: "Invalid" }, // Invalid data for schema test
   });
   server.get("/user/404", {
      status: 404,
      body: { error: "Not found" },
   });
   mocker = new FetchMocker({
      servers: [server],
   });
});

const UserSchema = z.object({
   id: z.number(),
   name: z.string(),
});

describe("rest api functionality", () => {
   it("applies the REST path only to methods in its registration", async () => {
      const methods = {
         getUser: (id: number) => ({
            method: "GET",
            path: `/users/${id}`,
            schema: z.string(),
         }),
      };
      const { client, fetch } = xtraFetch(async (url) =>
         Response.json(String(url)),
      )
         .with(baseUrl("https://api.example.com/v1/"))
         .with(restApi(methods, { path: "/api" }))
         .with(restApi({ health: () => ({ method: "GET", path: "health" }) }));

      const user = await client.getUser(42);
      expectTypeOf(client.getUser).parameters.toEqualTypeOf<[number]>();
      expectTypeOf(user.body).toEqualTypeOf<string | null>();
      expect(user.body).toBe("https://api.example.com/v1/api/users/42");
      expect((await client.health()).body).toBe(
         "https://api.example.com/v1/health",
      );
      expect((await fetch("status")).body).toBe(
         "https://api.example.com/v1/status",
      );
   });

   it("default behavior without schema", async () => {
      const { client } = xtraFetch(mocker.fetch)
         .with(baseUrl("https://api.example.com"))
         .with(
            restApi({
               getUser: (userId: number) => ({
                  path: `/user/${userId}`,
                  method: "GET",
               }),
            }),
         );

      expect(await client.getUser(1)).toMatchObject({
         success: true,
         error: null,
         body: { id: 1, name: "John" },
      });
   });

   it("validates response with schema - success", async () => {
      const { client } = xtraFetch(mocker.fetch)
         .with(baseUrl("https://api.example.com"))
         .with(
            restApi({
               getUser: (userId: number) => ({
                  path: `/user/${userId}`,
                  method: "GET",
                  schema: UserSchema,
               }),
            }),
         );

      const result = await client.getUser(1);

      expect(result).toMatchObject({
         success: true,
         error: null,
         body: { id: 1, name: "John" },
      });
      if (result.success) {
         expectTypeOf(result.body).toEqualTypeOf<{
            id: number;
            name: string;
         }>();
      }
   });

   it("validates response with schema - validation failure", async () => {
      const { client } = xtraFetch(mocker.fetch)
         .with(baseUrl("https://api.example.com"))
         .with(
            restApi({
               getUser: (userId: number) => ({
                  path: `/user/${userId}`,
                  method: "GET",
                  schema: UserSchema,
               }),
            }),
         );

      // User 2 has invalid data (id is string instead of number)
      const result = await client.getUser(2);

      expect(result.success).toBe(false);
      expect(result.error).not.toBeNull();
      expect(result.body).toBeNull();
      expect(result.error).toMatchObject({
         type: "validation",
         issues: [
            {
               message: expect.stringContaining(
                  "Invalid input: expected number, received string",
               ),
            },
         ],
      });
   });

   it("returns HTTP error before validation", async () => {
      const { client } = xtraFetch(mocker.fetch)
         .with(baseUrl("https://api.example.com"))
         .with(
            restApi({
               getUser: (userId: number) => ({
                  path: `/user/${userId}`,
                  method: "GET",
                  schema: UserSchema,
               }),
            }),
         );

      // User 404 returns HTTP 404 error
      const result = await client.getUser(404);

      expect(result.error).not.toBeNull();
      expect(result.body).toBeNull();
      // Should be HTTP error, not validation error
      expect(result.error).toMatchObject({
         status: 404,
         body: { error: "Not found" },
      });
   });

   it("supports multiple restApi calls (composability)", async () => {
      const { client } = xtraFetch(mocker.fetch)
         .with(baseUrl("https://api.example.com"))
         .with(
            restApi({
               getUser: (userId: number) => ({
                  path: `/user/${userId}`,
                  method: "GET",
               }),
            }),
         )
         .with(
            restApi({
               // This would be a different endpoint in real usage
               getUserById: (userId: number) => ({
                  path: `/user/${userId}`,
                  method: "GET",
                  schema: UserSchema,
               }),
            }),
         );

      // Both methods should be available
      const result1 = await client.getUser(1);
      const result2 = await client.getUserById(1);

      if (result2.body) {
         expectTypeOf(result2.body).toMatchObjectType<
            z.infer<typeof UserSchema>
         >();
      }

      expect(result1).toMatchObject({
         success: true,
         error: null,
         body: { id: 1, name: "John" },
      });
      expect(result2).toMatchObject({
         success: true,
         error: null,
         body: { id: 1, name: "John" },
      });
   });
});
