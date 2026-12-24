# Built-in Middleware — Design

Use `.with()` to add middleware to a client. Use `when()` to apply a group of middleware to selected requests.

## Conditional middleware

`when(matcher, ...middleware)` checks the current request each time the chain reaches it.
If the matcher returns `true`, the group runs in the order supplied. Otherwise, the request skips the group and continues.

| Matcher                          | What it checks                                                                                                                             |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `method("GET", "HEAD")`          | The HTTP method matches one of the names, ignoring case.                                                                                   |
| `prefix("/private/", "/admin/")` | The URL path starts with one of the prefixes. The check is case-sensitive and ignores the query and fragment. A leading slash is optional. |
| `server("https://api.example")`  | The absolute HTTP or HTTPS URL has the same scheme, host and port as one of the supplied URLs. Relative requests do not match.             |

A custom `Matcher` is a synchronous function that returns a boolean. It can read `url`, `method`, `headers`, `body` and `init`.
Combine matchers with ordinary JavaScript operators.

```ts
const onApi = server("https://api.example");
const isPrivate = prefix("/private/");

const { fetch } = xtraFetch()
   .with(
      baseUrl(
         "https://api.example",
         when(
            (request) => onApi(request) && isPrivate(request),
            bearer(getToken),
            headers({ "x-client": "dashboard" }),
         ),
      ),
   )
   .with(retry());
```

Here `baseUrl()` resolves the URL before the origin check. A request to `/private/items` gets the token.
A request to `https://other.example/private/items` skips both the token and the extra header.

- Put `when()` inside a saga branch to limit its effect to that endpoint.
- Supply one or more middleware functions. Each must preserve the response type. Register client generators such as `restApi()` separately.

## `baseUrl(basePath, ...inner?)`

Joins a relative path to `basePath` with a slash. Both `items` and `/items` resolve to `https://a.example/api/items` when the base is `https://a.example/api/`. Absolute HTTP and HTTPS URLs keep their original value.

- A subsequent middleware sees the rewritten `ctx.url`.
- Optionally takes additional middlewares as variadic args; those run _under_ `baseUrl` for the rest of the chain. This is sugar for grouping middlewares logically under a base URL.

## `headers(init)`

Merges a fixed set of headers into every request. Accepts the same shapes as `RequestInit.headers` (`Headers`, `[k,v][]`, plain object). Per-request headers take precedence over `headers()`'s additions only if set after `headers()` runs in the chain.

## `bearer(token, refresh?)`

Adds `authorization: Bearer <token>` to every request.

- `token` is a function (sync or async) returning the current token, called once per request before dispatch.
- If `refresh` is supplied **and** the downstream call returns a `{ status: 401 }` error, `refresh()` is awaited, a new token is fetched, and the request is retried **once**.
- A second 401 is returned as-is; no further retries.

## `statusCodes(...statuses)`

Whitelists HTTP statuses that would otherwise be treated as errors. If a downstream `{ error: { status, body } }` matches one of the listed statuses, it is converted into `{ success: true, error: null, body }` — the status's payload becomes the success body. The type of `body` gains `Json`, and `response.status` keeps the original status.

Useful for APIs that signal "expected" non-2xx outcomes (e.g. `404` for "not found" returning a meaningful payload).

## `parser(contentType, parseFn)`

Registers a custom response parser for a content type.

- Adds `contentType` to the request's `Accept` header.
- When the response's `content-type` matches, `parseFn(response)` is called and its return value becomes `body`.
- Adds the return type of `parseFn` to the type of `body`. Other content types still use the default parsing.

```ts
const { fetch } = xtraFetch().with(parser("application/xml", parseXml));

const result = await fetch("/feed"); // body: Json | XmlDoc
```

Add `parser()` in its own `.with()` call, not inside `when()` or `baseUrl()`, and before middleware that reads `body`. Middleware added before the parser gets
`null` as the `body` of a response that the parser handled.

Parsers are matched in reverse registration order; the most recently added parser has priority.

## `retry(options?)`

Repeats a failed request. By default it repeats only `GET` and `HEAD` requests, because a repeated write can apply twice.

```ts
retry();
retry({ maxRetries: 5, delay: 200 });
retry({ delay: jitter(exponential({ initial: 500, max: 10_000 })) });
retry({ methods: ["GET", "HEAD", "PUT"], delay: (attempt) => attempt * 300 });
```

| Option        | Default                     | Purpose                                                                                   |
| ------------- | --------------------------- | ----------------------------------------------------------------------------------------- |
| `methods`     | `["GET", "HEAD"]`           | HTTP methods to repeat, ignoring case. The list replaces the default.                     |
| `maxRetries`  | `3`                         | Number of additional attempts after the first.                                            |
| `delay`       | `exponential()`             | Milliseconds before a retry, or a function that receives the retry number, starting at 1. |
| `shouldRetry` | `NetworkError`, 5xx and 429 | Function that receives the result and returns `true` to retry.                            |

| Delay function                  | Result                                                                          |
| ------------------------------- | ------------------------------------------------------------------------------- |
| `exponential({ initial, max })` | Starts at `initial` (50 ms) and doubles on each retry, up to `max` (30,000 ms). |
| `jitter(delay)`                 | Random time between 0 and `delay`. It accepts a number or a delay function.     |

- **Longer failures.** The default delays total 350 ms. Set a larger `initial` for rate limits and server restarts.
- **JSON-RPC.** Each call is a POST. To retry read-only procedures, add `retry({ methods: ["POST"] })` before their `jsonRpc()` registration.
- **With `when()`.** Both conditions apply, so `when(method("POST"), retry())` never retries. Use `methods` instead.
- **Proof first.** The default retries only a `NetworkError`, HTTP 5xx and HTTP 429. It does not retry invalid JSON or an error in a custom parser.
- **Exceptions.** An exception from middleware goes to the caller without a retry. If a `bearer()` token request can fail, add `retry()` to the client that requests the token.
- **Abort.** Aborting the request stops retries. If the signal fires during the delay, the middleware returns the last result.

## `httpSignature(options)`

Signs each request as [RFC 9421](https://www.rfc-editor.org/rfc/rfc9421) specifies. It sets the `Signature-Input` and `Signature` headers under the label `sig`.

```ts
const { fetch } = xtraFetch().with(
   baseUrl(
      "https://api.example",
      httpSignature({
         keyId: "my-key",
         algorithm: "ed25519",
         sign: (data) => crypto.subtle.sign("Ed25519", privateKey, data),
      }),
   ),
);
```

| Option       | Default                                        | Purpose                                                                                       |
| ------------ | ---------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `keyId`      | Required                                       | Value of the `keyid` parameter. The server uses it to find the key.                           |
| `sign`       | Required                                       | Function (sync or async) that receives the signature base as bytes and returns the signature. |
| `algorithm`  | Omitted                                        | Value of the `alg` parameter. It does not select the algorithm that `sign` uses.              |
| `components` | `["@method", "@target-uri", "content-digest"]` | Parts of the request to sign, in order. Use the names below or the name of a request header.  |

- **Derived components.** `@method`, `@target-uri`, `@authority`, `@scheme`, `@path` and `@query`. Component parameters such as `;sf` are not available.
- **Body.** If the request has a body and `components` contains `content-digest`, the middleware sets `Content-Digest` to the SHA-256 hash of the body. It replaces an existing value. If the request has no body, the signature omits this component.
- **Headers.** Set each header that you list in `components` yourself, including `content-type`. The middleware does not see the headers that `fetch` adds. Browsers do not let code set `Date`, `Host` or `Content-Length`, so do not list these headers in a browser.
- **Position.** The middleware needs the absolute URL, so put it inside `baseUrl()`. Middleware that runs after it must not change a signed part. In a saga, put one signer in each branch.
- **Retries.** Add `retry()` in a subsequent `.with()` to get a new signature for each attempt.
- **Failures.** The call rejects before it sends the request if a listed header is missing, a signed value is not printable ASCII, or `content-digest` applies to a `ReadableStream` or `FormData` body. An unknown or duplicate component throws a `TypeError` when you create the middleware.

## Composition notes

- All middlewares above are independent and composable in any order. `bearer` typically sits above `baseUrl` so the token applies to every endpoint.
- Every middleware strictly wraps the downstream chain.
