import { FetchMocker, MockServer } from "mentoss";
import { describe, expect, it } from "vitest";
import { baseUrl, restApi, xtraFetch } from "..";

const server = new MockServer("https://api.example.com");
server.get("/user/1", {
   status: 200,
   body: { id: 1, name: "John" },
});
const mocker = new FetchMocker({
   servers: [server],
});

describe("rest api functionality", () => {
   it("default behavior", async () => {
      const api = restApi({
         getUser: (userId: number) => ({
            path: `/user/${userId}`,
            method: "GET",
         }),
      });

      const xtra = xtraFetch(mocker.fetch).with(
         baseUrl("https://api.example.com"),
         api,
      );

      // Use the __createClient to get a properly typed client
      const client = api.__createClient(xtra.fetch);

      expect(await client.getUser(1)).toEqual({
         error: null,
         body: { id: 1, name: "John" },
      });
   });
});
