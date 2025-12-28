import { FetchMocker, MockServer } from "mentoss";
import { beforeEach, describe, expect, it } from "vitest";
import { baseUrl, bearer, headers, statusCodes, xtraFetch } from "..";

function createMocker() {
   const server = new MockServer("https://api.example.com");
   server.get("/", {
      status: 200,
      body: { message: "Hello World" },
   });
   server.post("/", {
      status: 404,
      body: { message: "Page Not Found" },
   });
   server.get("/weird", {
      status: 200,
      headers: {
         "x-application-weird": "true",
      },
      body: Buffer.from([1, 2, 3, 4]),
   });
   server.get(
      {
         url: "/protected",
         headers: {
            "X-Api-Token": "Token",
         },
      },
      {
         status: 200,
         body: { data: "Protected" },
      },
   );
   server.get(
      {
         url: "/me",
         headers: {
            authorization: "Bearer Token",
         },
      },
      {
         status: 200,
         body: { userId: 1 },
      },
   );
   server.get(
      {
         url: "/me",
      },
      {
         status: 401,
      },
   );
   return new FetchMocker({
      servers: [server],
   });
}

let mocker: FetchMocker;

beforeEach(() => {
   mocker = createMocker();
});

describe("basic functionality", () => {
   it("default behavior", async () => {
      const { fetch } = xtraFetch(mocker.fetch);

      expect(await fetch("https://api.example.com")).toEqual({
         error: null,
         body: {
            message: "Hello World",
         },
      });

      const response = await fetch("https://api.example.com", {
         method: "POST",
      });
      expect(response.error).toEqual({
         status: 404,
         body: {
            message: "Page Not Found",
         },
      });
   });

   it("set custom ok status codes", async () => {
      expect(
         await xtraFetch(mocker.fetch)
            .with(statusCodes(200, 404))
            .fetch("https://api.example.com", { method: "POST" }),
      ).toEqual({
         error: null,
         body: { message: "Page Not Found" },
      });
   });

   // TODO: parser middleware needs architecture changes to work properly
   // it.skip("custom parser", async () => {
   //    const { fetch } = xtraFetch(mocker.fetch).with(
   //       parser("x-application-weird", (response) => response.arrayBuffer()),
   //    );
   //
   //    expect(await fetch("https://api.example.com/weird")).toEqual({
   //       error: null,
   //       body: Buffer.from([1, 2, 3, 4]),
   //    });
   // });

   it("send headers", async () => {
      const { fetch } = xtraFetch(mocker.fetch).with(
         headers({ "X-Api-Token": "Token" }),
      );

      expect(await fetch("https://api.example.com/protected")).toEqual({
         error: null,
         body: { data: "Protected" },
      });
   });

   it("base url", async () => {
      const { fetch } = xtraFetch(mocker.fetch).with(
         baseUrl("https://api.example.com"),
      );

      expect(await fetch("/")).toEqual({
         error: null,
         body: { message: "Hello World" },
      });
   });

   it("base url with headers", async () => {
      const { fetch } = xtraFetch(mocker.fetch).with(
         baseUrl("https://api.example.com"),
         headers({ "X-Api-Token": "Token" }),
      );

      expect(await fetch("/protected")).toEqual({
         error: null,
         body: { data: "Protected" },
      });
   });

   it("bearer", async () => {
      const { fetch } = xtraFetch(mocker.fetch).with(
         baseUrl("https://api.example.com"),
         bearer(() => "Token"),
      );

      expect(await fetch("/me")).toEqual({
         error: null,
         body: { userId: 1 },
      });
   });

   it("bearer refresh and retry on 401", async () => {
      let token = "Wrong Token";

      const { fetch } = xtraFetch(mocker.fetch).with(
         baseUrl("https://api.example.com"),
         bearer(
            () => token,
            () => {
               token = "Token";
            },
         ),
      );

      expect(await fetch("/me")).toEqual({
         error: null,
         body: { userId: 1 },
      });
   });
});
