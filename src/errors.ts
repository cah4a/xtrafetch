export class XtraFetchError extends Error {
   constructor(message: string) {
      super(`Network request failed: ${message}`)
   }
}
