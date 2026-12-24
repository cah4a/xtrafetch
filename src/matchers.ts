import { hasClientMethods } from "./generator";
import { composeMiddleware } from "./middleware";
import type {
   Json,
   NoClient,
   XtraFetchContext,
   XtraFetchMiddleWare,
   XtraResponse,
} from "./types";
import { isHttpUrl } from "./url";

type MatchRequest = Readonly<
   Omit<XtraFetchContext<unknown>, "next" | "headers">
> & {
   readonly headers: Readonly<Record<string, string>>;
};

export type Matcher = (request: MatchRequest) => boolean;

type ConditionalMiddleware<T> = NoClient & XtraFetchMiddleWare<NoInfer<T>>;

export function method(...methods: string[]): Matcher {
   const accepted = new Set(methods.map((name) => name.toUpperCase()));
   return (request) => accepted.has(request.method.toUpperCase());
}

export function prefix(...paths: string[]): Matcher {
   const prefixes = paths.map((path) =>
      path.startsWith("/") ? path : `/${path}`,
   );

   return ({ url }) => {
      const pathname = parseUrl(url, "https://relative.invalid")?.pathname;
      return (
         pathname !== undefined &&
         prefixes.some((path) => pathname.startsWith(path))
      );
   };
}

export function server(...urls: string[]): Matcher {
   const origins = new Set<string>();
   for (const url of urls) {
      const origin = parseUrl(url)?.origin;
      if (origin === undefined) {
         throw new TypeError("server() requires absolute HTTP or HTTPS URLs");
      }
      origins.add(origin);
   }

   return ({ url }) => {
      const origin = parseUrl(url)?.origin;
      return origin !== undefined && origins.has(origin);
   };
}

function parseUrl(url: string, relativeBase?: string) {
   try {
      if (isHttpUrl(url)) {
         return new URL(url);
      }
      return relativeBase ? new URL(url, relativeBase) : undefined;
   } catch {
      return undefined;
   }
}

export function when<T = XtraResponse<Json>>(
   matches: Matcher,
   ...middleware: [ConditionalMiddleware<T>, ...ConditionalMiddleware<T>[]]
): XtraFetchMiddleWare<T> {
   if (middleware.length === 0) {
      throw new TypeError("when() requires at least one middleware");
   }
   if (middleware.some(hasClientMethods)) {
      throw new TypeError("Apply client generators outside when()");
   }

   return (ctx) => {
      if (matches(ctx) !== true) {
         return ctx.next();
      }

      return composeMiddleware(middleware, ctx);
   };
}
