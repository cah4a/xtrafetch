import { FetchMocker, MockServer } from "mentoss";
import { beforeEach, describe, expect, it } from "vitest";
import { baseUrl, headers, parser, xtraFetch } from "..";

let server: MockServer;
let mocker: FetchMocker;

beforeEach(() => {
   server = new MockServer("https://api.example.com");

   // JSON endpoint
   server.get("/data.json", {
      status: 200,
      headers: { "content-type": "application/json" },
      body: { message: "Hello JSON" },
   });

   // XML endpoint
   server.get("/data.xml", {
      status: 200,
      headers: { "content-type": "application/xml" },
      body: "<message>Hello XML</message>",
   });

   // Custom binary endpoint
   server.get("/data.bin", {
      status: 200,
      headers: { "content-type": "application/octet-stream" },
      body: Buffer.from([1, 2, 3, 4]),
   });

   // Protobuf-like endpoint
   server.get("/data.proto", {
      status: 200,
      headers: { "content-type": "application/protobuf" },
      body: Buffer.from([0x08, 0x96, 0x01]), // Mock protobuf data
   });

   mocker = new FetchMocker({
      servers: [server],
   });
});

describe("parser middleware", () => {
   it("uses default JSON parser when no custom parser matches", async () => {
      const { fetch } = xtraFetch(mocker.fetch).with(
         baseUrl("https://api.example.com"),
      );

      const result = await fetch("/data.json");

      expect(result).toMatchObject({
         success: true,
         error: null,
         body: { message: "Hello JSON" },
      });
   });

   it("uses custom parser for matching content-type", async () => {
      const { fetch } = xtraFetch(mocker.fetch)
         .with(baseUrl("https://api.example.com"))
         .with(
            parser("application/xml", async (response) => {
               const text = await response.text();
               // Simple XML parsing - extract text content
               const match = text.match(/<message>(.*?)<\/message>/);
               return match ? match[1] : text;
            }),
         );

      const result = await fetch("/data.xml");

      expect(result).toMatchObject({
         success: true,
         error: null,
         body: "Hello XML",
      });
   });

   it("uses custom parser for binary data", async () => {
      const { fetch } = xtraFetch(mocker.fetch)
         .with(baseUrl("https://api.example.com"))
         .with(
            parser("application/octet-stream", async (response) => {
               const buffer = await response.arrayBuffer();
               return Array.from(new Uint8Array(buffer));
            }),
         );

      const result = await fetch("/data.bin");

      expect(result).toMatchObject({
         success: true,
         error: null,
         body: [1, 2, 3, 4],
      });
   });

   it("supports multiple custom parsers (chain of responsibility)", async () => {
      const { fetch } = xtraFetch(mocker.fetch)
         .with(baseUrl("https://api.example.com"))
         .with(
            parser("application/xml", async (response) => {
               const text = await response.text();
               const match = text.match(/<message>(.*?)<\/message>/);
               return match ? match[1] : text;
            }),
         )
         .with(
            parser("application/protobuf", async (response) => {
               const buffer = await response.arrayBuffer();
               const bytes = new Uint8Array(buffer);
               // Mock protobuf decoding - just return the bytes as object
               return { decoded: Array.from(bytes) };
            }),
         );

      const xmlResult = await fetch("/data.xml");
      expect(xmlResult).toMatchObject({
         success: true,
         error: null,
         body: "Hello XML",
      });

      const protoResult = await fetch("/data.proto");
      expect(protoResult).toMatchObject({
         success: true,
         error: null,
         body: { decoded: [0x08, 0x96, 0x01] },
      });

      // JSON should still work with default parser
      const jsonResult = await fetch("/data.json");
      expect(jsonResult).toMatchObject({
         success: true,
         error: null,
         body: { message: "Hello JSON" },
      });
   });

   it("falls back to default parser when custom parser doesn't match", async () => {
      const { fetch } = xtraFetch(mocker.fetch)
         .with(baseUrl("https://api.example.com"))
         .with(
            parser("application/xml", async (response) => {
               const text = await response.text();
               return `XML: ${text}`;
            }),
         );

      // Request JSON endpoint - should use default parser, not XML parser
      const result = await fetch("/data.json");

      expect(result).toMatchObject({
         success: true,
         error: null,
         body: { message: "Hello JSON" },
      });
   });

   it("parser works when other middleware is applied after and before it", async () => {
      const { fetch } = xtraFetch(mocker.fetch)
         .with(baseUrl("https://api.example.com"))
         .with(
            parser("application/xml", async (response) => {
               const text = await response.text();
               const match = text.match(/<message>(.*?)<\/message>/);
               return match ? match[1] : text;
            }),
         )
         .with(headers({ "x-custom": "header" }));

      const result = await fetch("/data.xml");

      expect(result).toMatchObject({
         success: true,
         error: null,
         body: "Hello XML",
      });
   });
});

describe("parser Accept header accumulation", () => {
   it("sets Accept header for single custom parser", async () => {
      let capturedAccept: string | null = null;

      const testServer = new MockServer("https://test.example.com");
      testServer.get("/test", (req) => {
         capturedAccept = req.headers.get("accept");
         return {
            status: 200,
            headers: { "content-type": "application/xml" },
            body: "<data>test</data>",
         };
      });

      const testMocker = new FetchMocker({ servers: [testServer] });

      const { fetch } = xtraFetch(testMocker.fetch)
         .with(baseUrl("https://test.example.com"))
         .with(
            parser("application/xml", async (response) => {
               return response.text();
            }),
         );

      await fetch("/test");

      expect(capturedAccept).toBeDefined();
      expect(capturedAccept).toContain("application/xml");
      expect(capturedAccept).toContain("application/json");
      expect(capturedAccept).toContain("text/plain");
   });

   it("accumulates Accept headers for multiple parsers", async () => {
      let capturedAccept: string | null = null;

      const testServer = new MockServer("https://test.example.com");
      testServer.get("/test", (req) => {
         capturedAccept = req.headers.get("accept");
         return {
            status: 200,
            headers: { "content-type": "application/json" },
            body: { test: true },
         };
      });

      const testMocker = new FetchMocker({ servers: [testServer] });

      const { fetch } = xtraFetch(testMocker.fetch)
         .with(baseUrl("https://test.example.com"))
         .with(
            parser("application/xml", async (response) => {
               return response.text();
            }),
         )
         .with(
            parser("application/protobuf", async (response) => {
               return response.arrayBuffer();
            }),
         );

      await fetch("/test");

      expect(capturedAccept).toBeDefined();
      expect(capturedAccept).toContain("application/xml");
      expect(capturedAccept).toContain("application/protobuf");
      expect(capturedAccept).toContain("application/json");
      expect(capturedAccept).toContain("text/plain");
   });

   it("does not duplicate content types in Accept header", async () => {
      let capturedAccept: string | null = null;

      const testServer = new MockServer("https://test.example.com");
      testServer.get("/test", (req) => {
         capturedAccept = req.headers.get("accept");
         return {
            status: 200,
            headers: { "content-type": "application/json" },
            body: { test: true },
         };
      });

      const testMocker = new FetchMocker({ servers: [testServer] });

      const { fetch } = xtraFetch(testMocker.fetch)
         .with(baseUrl("https://test.example.com"))
         .with(
            parser("application/xml", async (response) => {
               return response.text();
            }),
         )
         .with(
            parser("application/xml", async (response) => {
               return response.text();
            }),
         );

      await fetch("/test");

      expect(capturedAccept).toBeDefined();
      const acceptTypes = (capturedAccept || "")
         .split(",")
         .map((t) => t.trim());
      const xmlCount = acceptTypes.filter((t) =>
         t.includes("application/xml"),
      ).length;

      expect(xmlCount).toBe(1);
   });
});
