import type {
   BaseFetch,
   ClientGenerator,
   XtraFetchContext,
   XtraResponse,
} from "./types";

type Method<Config, Args extends unknown[] = never[]> = (
   ...args: Args
) => Config;

export type MethodMap<Methods, Keys extends keyof Methods, Config> = Methods &
   Record<string, Method<Config>> & {
      [K in Keys]: Methods[K] extends Method<Config>
         ? Methods[K]
         : Method<Config, unknown[]>;
   };

export function hasClientMethods(middleware: object): boolean {
   return (
      "__createClient" in middleware && middleware.__createClient !== undefined
   );
}

export function createGenerator<Args extends unknown[], Config, Call>(
   methods: Record<string, Method<Config, Args>>,
   register: (
      fetch: BaseFetch<XtraResponse>,
   ) => (prepare: () => Config) => Call,
): ClientGenerator<Record<string, Method<Call, Args>>> {
   const createClient = (fetch: BaseFetch<XtraResponse>) => {
      const execute = register(fetch);
      return Object.fromEntries(
         Object.entries(methods).map(([name, method]) => {
            const call = (...args: Args) => execute(() => method(...args));
            return [name, call] as const;
         }),
      );
   };
   return Object.assign(
      <T extends XtraResponse>(ctx: XtraFetchContext<T>) => ctx.next(),
      { __createClient: createClient },
   );
}
