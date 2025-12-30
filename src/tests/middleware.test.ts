import { FetchMocker, MockServer } from "mentoss";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
   baseUrl,
   bearer,
   eventListener,
   headers,
   limiter,
   stats,
   statusCodes,
   xtraFetch,
} from "..";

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

describe("middleware", () => {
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

describe("event system", () => {
   it("eventListener receives events from middleware", async () => {
      const limiterStateHandler = vi.fn();
      const limiterWaitedHandler = vi.fn();

      // eventListener must come AFTER limiter in the chain
      // because .with() wraps in reverse order (last runs first)
      const { fetch } = xtraFetch(mocker.fetch)
         .with(baseUrl("https://api.example.com"))
         .with(limiter({ requestsPerSecond: 10 }))
         .with(
            eventListener({
               "limiter:state": limiterStateHandler,
               "limiter:waited": limiterWaitedHandler,
            }),
         );

      await fetch("/");

      // Should have received limiter:state events
      expect(limiterStateHandler).toHaveBeenCalled();
      expect(limiterStateHandler.mock.calls[0][0]).toHaveProperty("capacity");
      expect(limiterStateHandler.mock.calls[0][0]).toHaveProperty(
         "queueLength",
      );
   });

   it("stats middleware collects limiter events", async () => {
      const [statsMiddleware, getStats] = stats();

      // stats must come AFTER limiter in the chain
      const { fetch } = xtraFetch(mocker.fetch)
         .with(baseUrl("https://api.example.com"))
         .with(limiter({ requestsPerSecond: 10 }))
         .with(statsMiddleware);

      await fetch("/");

      const clientStats = getStats();
      expect(clientStats.limiter).toBeDefined();
      expect(clientStats.limiter?.currentCapacity).toBeDefined();
   });

   it("events bubble up through composed middleware", async () => {
      const allEvents: Array<{ event: string; data: unknown }> = [];

      // eventListener must come AFTER the nested middleware
      const { fetch } = xtraFetch(mocker.fetch)
         .with(baseUrl("https://api.example.com"))
         .with(
            baseUrl("", limiter({ requestsPerSecond: 10 })), // nested middleware
         )
         .with(
            eventListener({
               "limiter:state": (data) =>
                  allEvents.push({ event: "limiter:state", data }),
            }),
         );

      await fetch("/");

      // Events from nested limiter should bubble up
      expect(allEvents.some((e) => e.event === "limiter:state")).toBe(true);
   });
});
