/**
 * Matchers - Conditional middleware application
 * 
 * Matchers determine when middleware should be applied
 */

import type { Matcher, FetchContext } from './types';

/**
 * Match requests to specific server(s)
 * 
 * @example
 * .with(server("https://api.example.com"), limiter({ rps: 10 }))
 */
export function server(...urls: string[]): Matcher {
  const origins = urls.map(url => new URL(url).origin);
  
  return (context: FetchContext) => {
    return origins.includes(context.metadata.url.origin);
  };
}

/**
 * Match requests with specific path prefix
 * 
 * @example
 * .with(prefix("/api/v1"), headers({ "X-API-Version": "1" }))
 */
export function prefix(...prefixes: string[]): Matcher {
  return (context: FetchContext) => {
    const pathname = context.metadata.url.pathname;
    return prefixes.some(p => pathname.startsWith(p));
  };
}

/**
 * Match requests by HTTP method
 *
 * @example
 * .with(method("POST", "PUT"), bodyLogger())
 */
export function method(...methods: string[]): Matcher {
  const upperMethods = methods.map(m => m.toUpperCase());

  return (context: FetchContext) => {
    return upperMethods.includes(context.metadata.method.toUpperCase());
  };
}

/**
 * Match requests by header value
 *
 * @example
 * .with(header("Content-Type", "application/json"), jsonParser())
 * .with(header("Accept", /json/), jsonResponse())
 */
export function header(name: string, value: string | RegExp): Matcher {
  return (context: FetchContext) => {
    const headerValue = context.request.headers.get(name);
    if (!headerValue) return false;

    if (typeof value === 'string') {
      return headerValue === value;
    } else {
      return value.test(headerValue);
    }
  };
}

/**
 * Match requests by custom predicate
 *
 * @example
 * .with(custom(ctx => ctx.metadata.url.searchParams.has("debug")), logger())
 */
export function custom(predicate: (context: FetchContext) => boolean): Matcher {
  return predicate;
}

/**
 * Combine matchers with AND logic
 * 
 * @example
 * .with(and(server("https://api.example.com"), method("POST")), rateLimiter())
 */
export function and(...matchers: Matcher[]): Matcher {
  return (context: FetchContext) => {
    return matchers.every(m => m(context));
  };
}

/**
 * Combine matchers with OR logic
 * 
 * @example
 * .with(or(server("https://api1.com"), server("https://api2.com")), auth())
 */
export function or(...matchers: Matcher[]): Matcher {
  return (context: FetchContext) => {
    return matchers.some(m => m(context));
  };
}

/**
 * Negate a matcher
 * 
 * @example
 * .with(not(server("https://public-api.com")), bearer(() => token))
 */
export function not(matcher: Matcher): Matcher {
  return (context: FetchContext) => {
    return !matcher(context);
  };
}

