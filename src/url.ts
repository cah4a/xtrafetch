export function isHttpUrl(url: string): boolean {
   return /^https?:/i.test(url.trimStart().replace(/[\t\r\n]/g, ""));
}

export function joinBaseUrl(base: string, url: string): string {
   if (base === "" || isHttpUrl(url)) {
      return url;
   }
   if (url === "" || url.startsWith("?") || url.startsWith("#")) {
      return base + url;
   }

   const prefix = base.endsWith("/") ? base : `${base}/`;
   const path = url.startsWith("/") ? url.slice(1) : url;
   return prefix + path;
}
