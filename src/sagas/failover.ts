import { isRetryable, responseError } from "../response";
import type { Saga } from "../types";

function canRepeat(options?: RequestInit): boolean {
   const method = options?.method?.toUpperCase() ?? "GET";

   return (
      (method === "GET" || method === "HEAD") &&
      options?.body == null &&
      !options?.signal?.aborted
   );
}

export function failover(): Saga {
   return {
      createFetch(branches) {
         return async (url, options) => {
            if (!canRepeat(options)) {
               return branches[0](url, options);
            }

            const last = branches.length - 1;
            for (let index = 0; index < last; index++) {
               try {
                  const result = await branches[index](url, options);
                  if (options?.signal?.aborted || !isRetryable(result)) {
                     return result;
                  }
               } catch (error) {
                  if (options?.signal?.aborted) {
                     throw error;
                  }
               }
            }

            return branches[last](url, options);
         };
      },
   };
}

export function race(): Saga {
   return {
      createFetch(branches) {
         return async (url, options) => {
            if (branches.length === 1 || !canRepeat(options)) {
               return branches[0](url, options);
            }

            const controllers = branches.map(() => new AbortController());
            const pending = new Set(controllers);
            const signal = options?.signal;
            const cancel = () => {
               for (const controller of pending) {
                  controller.abort(signal?.reason);
               }
            };

            signal?.addEventListener("abort", cancel, { once: true });
            try {
               const requests = branches.map(async (send, index) => {
                  const controller = controllers[index];

                  try {
                     return await send(url, {
                        ...options,
                        signal: controller.signal,
                     });
                  } finally {
                     pending.delete(controller);
                  }
               });

               return await firstSuccess(requests);
            } finally {
               signal?.removeEventListener("abort", cancel);
               cancel();
            }
         };
      },
   };
}

function firstSuccess<T>(requests: readonly Promise<T>[]): Promise<T> {
   return new Promise((resolve) => {
      let remaining = requests.length;

      const failed = () => {
         remaining--;
         if (remaining === 0) {
            resolve(requests[0]);
         }
      };

      for (const request of requests) {
         request.then((result) => {
            if (responseError(result)) {
               failed();
            } else {
               resolve(result);
            }
         }, failed);
      }
   });
}
