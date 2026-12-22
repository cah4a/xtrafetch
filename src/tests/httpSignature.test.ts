import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
   baseUrl,
   type HttpSignatureOptions,
   httpSignature,
   restApi,
   retry,
   xtraFetch,
} from "..";

const rfcRequest = {
   method: "POST",
   headers: {
      Date: "Tue, 20 Apr 2021 02:07:55 GMT",
      "Content-Type": "application/json",
      "Content-Length": "18",
   },
   body: '{"hello": "world"}',
};

function decodeBase64(base64: string) {
   return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

function recordRequests(statuses: number[] = []) {
   const sent: Headers[] = [];
   const { with: extend } = xtraFetch(async (_url, init) => {
      sent.push(new Headers(init?.headers));
      return new Response("ok", { status: statuses.shift() ?? 200 });
   });
   return { sent, extend };
}

beforeEach(() => {
   vi.useFakeTimers({ toFake: ["Date"], now: 1618884473_000 });
});

afterEach(() => {
   vi.useRealTimers();
});

describe("httpSignature middleware", () => {
   it("matches the RFC 9421 B.2.5 hmac-sha256 example", async () => {
      const key = await crypto.subtle.importKey(
         "raw",
         decodeBase64(
            "uzvJfB4u3N0Jy4T7NZ75MDVcr8zSTInedJtkgcu46YW4XByzNJjxBdtjUkdJPBtbmHhIDi6pcl8jsasjlTMtDQ==",
         ),
         { name: "HMAC", hash: "SHA-256" },
         false,
         ["sign"],
      );
      const { sent, extend } = recordRequests();
      const { fetch } = extend(
         httpSignature({
            keyId: "test-shared-secret",
            components: ["Date", "@authority", "Content-Type"],
            sign: (data) => crypto.subtle.sign("HMAC", key, data),
         }),
      );

      await fetch("https://example.com/foo?param=Value&Pet=dog", rfcRequest);

      expect(sent[0].get("signature-input")).toBe(
         'sig=("date" "@authority" "content-type");created=1618884473;keyid="test-shared-secret"',
      );
      expect(sent[0].get("signature")).toBe(
         "sig=:pxcQw6G3AjtMBQjwo8XzkZf/bws5LelbaMk5rGIGtE8=:",
      );
   });

   it("matches the RFC 9421 B.2.6 ed25519 example", async () => {
      const key = await crypto.subtle.importKey(
         "pkcs8",
         decodeBase64(
            "MC4CAQAwBQYDK2VwBCIEIJ+DYvh6SEqVTm50DFtMDoQikTmiCqirVv9mWG9qfSnF",
         ),
         "Ed25519",
         false,
         ["sign"],
      );
      const { sent, extend } = recordRequests();
      const { fetch } = extend(
         httpSignature({
            keyId: "test-key-ed25519",
            components: [
               "date",
               "@method",
               "@path",
               "@authority",
               "content-type",
               "content-length",
            ],
            sign: (data) => crypto.subtle.sign("Ed25519", key, data),
         }),
      );

      await fetch("https://example.com/foo?param=Value&Pet=dog", rfcRequest);

      expect(sent[0].get("signature")).toBe(
         "sig=:wqcAqbmYJ2ji2glfAMaRy4gruYYnx2nEFN2HN6jrnDnQCK1u02Gb04v9EDgwUPiu4A0w6vuQv5lIp5WPpBKRCw==:",
      );
   });

   it("signs the resolved URL and body digest again on each retry", async () => {
      const bases: string[] = [];
      const { sent, extend } = recordRequests([503]);
      const { client } = extend(
         baseUrl(
            "https://API.example:443/v1",
            httpSignature({
               keyId: "key",
               algorithm: "ed25519",
               sign: (data) => {
                  bases.push(new TextDecoder().decode(data));
                  vi.setSystemTime(1618884480_000);
                  return new Uint8Array([bases.length]);
               },
            }),
         ),
      )
         .with(retry({ methods: ["POST"], delay: 1 }))
         .with(
            restApi({
               greet: () => ({
                  method: "POST",
                  path: "/greet?a=1#top",
                  body: { hello: "world" },
               }),
            }),
         );

      await client.greet();

      const digest = "sha-256=:k6I5cakU5erL8KjSUVTNownDwccvu5kU1Hxg88toFYg=:";
      const expectedBase = (created: number) =>
         [
            '"@method": POST',
            '"@target-uri": https://api.example/v1/greet?a=1',
            `"content-digest": ${digest}`,
            `"@signature-params": ("@method" "@target-uri" "content-digest");created=${created};keyid="key";alg="ed25519"`,
         ].join("\n");
      expect(bases).toEqual([
         expectedBase(1618884473),
         expectedBase(1618884480),
      ]);
      expect(sent.map((headers) => headers.get("signature"))).toEqual([
         "sig=:AQ==:",
         "sig=:Ag==:",
      ]);
      expect(sent[1].get("content-digest")).toBe(digest);
      expect(sent[1].get("content-type")).toBe("application/json");
   });

   it("omits content-digest from a request without a body", async () => {
      const { sent, extend } = recordRequests();
      const { fetch } = extend(
         httpSignature({ keyId: 'a"b', sign: () => new Uint8Array() }),
      );

      await fetch("https://example.com/");

      expect(sent[0].has("content-digest")).toBe(false);
      expect(sent[0].get("signature-input")).toBe(
         'sig=("@method" "@target-uri");created=1618884473;keyid="a\\"b"',
      );
   });

   it("sends nothing when it cannot sign the request", async () => {
      const { sent, extend } = recordRequests();
      const send = (
         options: Partial<HttpSignatureOptions>,
         init?: RequestInit,
      ) =>
         extend(
            httpSignature({
               keyId: "key",
               sign: () => new Uint8Array(),
               ...options,
            }),
         ).fetch("https://example.com/", init);

      await expect(send({ components: ["date"] })).rejects.toThrow('"date"');
      await expect(send({ keyId: "ключ" })).rejects.toThrow("ASCII");
      await expect(
         send({}, { method: "POST", body: new FormData() }),
      ).rejects.toThrow("FormData");
      await expect(
         send({}, { method: "POST", body: new ReadableStream() }),
      ).rejects.toThrow("ReadableStream");
      expect(sent).toHaveLength(0);
   });

   it("rejects unsupported and duplicate components", () => {
      const create = (...components: string[]) =>
         httpSignature({
            keyId: "key",
            sign: () => new Uint8Array(),
            components,
         });

      expect(() => create("@status")).toThrow("@status");
      expect(() => create("Date", "date")).toThrow("unique");
   });
});
