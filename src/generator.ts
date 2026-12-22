import type { XtraFetch, XtraFetchMiddleWare, XtraResponse } from "./types";

type Method<Config, Args extends unknown[] = never[]> = (
   ...args: Args
) => Config;

export type MethodMap<Methods, Keys extends keyof Methods, Config> = Methods &
   Record<string, Method<Config>> & {
      [K in Keys]: Methods[K] extends Method<Config>
         ? Methods[K]
         : Method<Config, unknown[]>;
   };

export type ClientGenerator<Client> = XtraFetchMiddleWare<
   XtraResponse,
   XtraResponse,
   Client
>;

export function createGenerator<Args extends unknown[], Config, Call>(
   methods: Record<string, Method<Config, Args>>,
   register: (
      fetch: XtraFetch<XtraResponse>["fetch"],
   ) => (prepare: () => Config) => Call,
) {
   const middleware: ClientGenerator<Record<string, Method<Call, Args>>> = (
      ctx,
   ) => ctx.next();
   middleware.__createClient = (fetch) => {
      const execute = register(fetch);
      return Object.fromEntries(
         Object.entries(methods).map(([name, method]) => {
            const call = (...args: Args) => execute(() => method(...args));
            return [name, call] as const;
         }),
      );
   };
   return middleware;
}
