import type {
   Json,
   MaybePromise,
   XtraFetchMiddleWare,
   XtraResponse,
} from "./types";

export type HttpSignatureOptions = {
   keyId: string;
   sign: (
      data: Uint8Array<ArrayBuffer>,
   ) => MaybePromise<ArrayBuffer | Uint8Array>;
   algorithm?: string;
   components?: readonly string[];
};

const derivedComponents = new Map<string, (request: Request) => string>([
   ["@method", (request) => request.method],
   ["@target-uri", (request) => request.url.split("#")[0]],
   ["@authority", (request) => new URL(request.url).host],
   ["@scheme", (request) => new URL(request.url).protocol.slice(0, -1)],
   ["@path", (request) => new URL(request.url).pathname],
   ["@query", (request) => new URL(request.url).search || "?"],
]);

export function httpSignature<T = XtraResponse<Json>>({
   keyId,
   sign,
   algorithm,
   components = ["@method", "@target-uri", "content-digest"],
}: HttpSignatureOptions): XtraFetchMiddleWare<T> {
   const configured = normalizeComponents(components);

   return async (ctx) => {
      const request = new Request(ctx.url, {
         method: ctx.method,
         headers: ctx.headers,
      });

      const covered = configured.filter(
         (name) => name !== "content-digest" || ctx.body !== undefined,
      );
      if (covered.includes("content-digest")) {
         request.headers.set("content-digest", await contentDigest(ctx.body));
      }

      const signatureParams = [
         `(${covered.map(quote).join(" ")})`,
         `created=${Math.floor(Date.now() / 1000)}`,
         `keyid=${quote(keyId)}`,
         ...(algorithm === undefined ? [] : [`alg=${quote(algorithm)}`]),
      ].join(";");
      const base = signatureBase(request, covered, signatureParams);
      const signature = await sign(new TextEncoder().encode(base));

      request.headers.set("signature-input", `sig=${signatureParams}`);
      request.headers.set("signature", `sig=${byteSequence(signature)}`);

      const headers: Record<string, string> = {};
      request.headers.forEach((value, name) => {
         headers[name] = value;
      });
      ctx.headers = headers;
      return ctx.next();
   };
}

function normalizeComponents(components: readonly string[]): string[] {
   const names = components.map((name) => name.toLowerCase());
   if (new Set(names).size !== names.length) {
      throw new TypeError("httpSignature() components must be unique");
   }

   for (const name of names) {
      if (name.startsWith("@") && !derivedComponents.has(name)) {
         throw new TypeError(`httpSignature() does not support "${name}"`);
      }
   }

   return names;
}

async function contentDigest(body: BodyInit | undefined): Promise<string> {
   if (body instanceof ReadableStream || body instanceof FormData) {
      throw new TypeError(
         "httpSignature() cannot digest a ReadableStream or FormData body",
      );
   }
   const bytes = await new Response(body).arrayBuffer();
   const hash = await crypto.subtle.digest("SHA-256", bytes);
   return `sha-256=${byteSequence(hash)}`;
}

function signatureBase(
   request: Request,
   components: string[],
   signatureParams: string,
): string {
   const lines = components.map(
      (name) => `${quote(name)}: ${componentValue(request, name)}`,
   );
   lines.push(`"@signature-params": ${signatureParams}`);

   if (!lines.every((line) => /^[ -~]*$/.test(line))) {
      throw new TypeError("httpSignature() can sign only printable ASCII");
   }
   return lines.join("\n");
}

function componentValue(request: Request, name: string): string {
   const derive = derivedComponents.get(name);
   if (derive) {
      return derive(request);
   }
   const value = request.headers.get(name);
   if (value === null) {
      throw new TypeError(`httpSignature() requires the "${name}" header`);
   }
   return value;
}

function quote(value: string): string {
   return `"${value.replace(/["\\]/g, "\\$&")}"`;
}

function byteSequence(data: ArrayBuffer | Uint8Array): string {
   return `:${btoa(String.fromCharCode(...new Uint8Array(data)))}:`;
}
