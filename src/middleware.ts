import type {
   ResponseParser,
   XtraFetchContext,
   XtraFetchMiddleWare,
} from "./types";

export type Executor<T> = (
   ctx: XtraFetchContext<T>,
   parsers?: ResponseParser[],
) => Promise<T>;

export function wrapMiddleware<T, U>(
   executor: Executor<T>,
   middleware: XtraFetchMiddleWare<T, U>,
): Executor<U> {
   return async (ctx, parsers = []) => {
      const innerCtx = withNext<T>(ctx, () => {
         throw new Error("Cannot call next() from base executor");
      });

      const next = (parser?: ResponseParser) =>
         executor(innerCtx, parser ? [...parsers, parser] : parsers);

      return middleware(withNext<T>(ctx, next));
   };
}

function withNext<T>(
   ctx: XtraFetchContext<unknown>,
   next: XtraFetchContext<T>["next"],
): XtraFetchContext<T> {
   return {
      get url() {
         return ctx.url;
      },
      set url(value: string) {
         ctx.url = value;
      },
      get method() {
         return ctx.method;
      },
      set method(value: string) {
         ctx.method = value;
      },
      get headers() {
         return ctx.headers;
      },
      set headers(value: Record<string, string>) {
         ctx.headers = value;
      },
      get body() {
         return ctx.body;
      },
      set body(value: BodyInit | undefined) {
         ctx.body = value;
      },
      init: ctx.init,
      next,
   };
}

export function composeMiddleware<T>(
   middleware: XtraFetchMiddleWare<T>[],
   ctx: XtraFetchContext<T>,
): Promise<T> {
   const dispatch = async (
      index: number,
      parser?: ResponseParser,
   ): Promise<T> => {
      const current = middleware[index];
      if (current === undefined) {
         return ctx.next(parser);
      }

      const next = (added?: ResponseParser) =>
         dispatch(index + 1, combineParsers(parser, added));
      return current(withNext(ctx, next));
   };

   return dispatch(0);
}

function combineParsers(
   previous?: ResponseParser,
   added?: ResponseParser,
): ResponseParser | undefined {
   if (previous === undefined) {
      return added;
   }
   if (added === undefined) {
      return previous;
   }
   return async (response) => {
      const result = await added(response);
      return result.handled ? result : previous(response);
   };
}
