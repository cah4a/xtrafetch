export function responseError(result: unknown): object | undefined {
   if (typeof result !== "object" || result === null || !("error" in result)) {
      return undefined;
   }
   const { error } = result;
   return typeof error === "object" && error !== null ? error : undefined;
}

export function isRetryable(result: unknown): boolean {
   const error = responseError(result);

   if (error === undefined) {
      return false;
   }

   if (!("status" in error)) {
      return error instanceof Error;
   }

   const { status } = error;

   return typeof status === "number" && (status >= 500 || status === 429);
}
