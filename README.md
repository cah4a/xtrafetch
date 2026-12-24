# xtrafetch

## Extremely composable fetch. Typed.

`fetch` gives you a `Response` and leaves the rest to you. xtrafetch is the rest. Each `.with()` adds one concern: a
base URL, a token, retries, routing across several servers. Each step updates the type of the client. At the end of the
chain, `client.getUser(42)` returns
`{ success, error, body }`, and your schema sets the type of `body`.

```ts
import {
   baseUrl,
   bearer,
   failover,
   restApi,
   retry,
   xtraFetch,
} from "xtrafetch";
import { z } from "zod";

const User = z.object({ id: z.number(), name: z.string() });

const { client } = xtraFetch()
   // Read from the EU server. If it fails, read from the US server.
   .with(
      failover(),
      baseUrl("https://eu.api.example", bearer(getEuToken)),
      baseUrl("https://us.api.example", bearer(getUsToken)),
   )
   // Retry failed GET and HEAD requests.
   .with(retry())
   // Add a typed method. `User` validates the response body.
   .with(
      restApi({
         getUser: (id: number) => ({
            method: "GET",
            path: `/users/${id}`,
            schema: User,
         }),
      }),
   );

const user = await client.getUser(42);
if (user.success) {
   console.log(user.body.name);
}
```

## Features

- **Errors are values.** HTTP errors, network errors, validation failures and JSON-RPC errors arrive in `error`. Check
  `success`, then read `body` or `error`.
- **Types come from the chain.** A middleware can change the response type. `restApi()` and
  `jsonRpc()` add typed methods to `client`.
- **Middleware for selected requests.** `when()` applies middleware by HTTP method, path prefix, server or your own
  function.
- **Routing across endpoints.** 11 strategies select an endpoint for each request. Round-robin, least-busy, failover and
  race are four of them.
- **Validation with Standard Schema.** Pass a schema to `fetch()` or to a typed method. Use Zod or a different library that implements
  [Standard Schema](https://standardschema.dev).

## Quick start

```ts
import { baseUrl, xtraFetch } from "xtrafetch";

const { fetch } = xtraFetch().with(baseUrl("https://api.example.com"));

const result = await fetch("/users/42");

if (result.success) {
   console.log(result.body);
} else if (result.error instanceof Error) {
   console.log(result.error.message);
} else if ("status" in result.error) {
   console.log(result.error.status, result.error.body);
}
```

To set the type of `body`, pass a schema:

```ts
const user = await fetch("/users/42", { schema: User });
```

Without a schema, `body` has the type `Json`.

| `success` | `error`            | `body`          | Cause                                                       |
| --------- | ------------------ | --------------- | ----------------------------------------------------------- |
| `true`    | `null`             | The parsed body | The server returned a 2xx status.                           |
| `false`   | `NetworkError`     | `null`          | The connection failed. `error.cause` is the original error. |
| `false`   | `Error`            | `null`          | The caller aborted the request, or the body is not valid.   |
| `false`   | `{ type, issues }` | `null`          | The body does not match the schema.                         |
| `false`   | `{ status, body }` | `null`          | The server returned a status outside 2xx.                   |

- `result.response` is the HTTP `Response`. Read `status` and `headers` from it. It is absent if no
  response arrived. xtrafetch has already read its body, so use `result.body`.
- xtrafetch parses the body as JSON if `content-type` includes `application/json`. Otherwise it parses the body as text.
- `xtraFetch()` uses `globalThis.fetch`. To replace it, pass your own function: `xtraFetch(myFetch)`.

## Middleware

| Middleware                     | Effect                                                                                                                   |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `baseUrl(base, ...inner)`      | Joins a relative URL to `base`. The `inner` middleware runs only for requests through this base.                         |
| `headers(init)`                | Adds fixed headers to each request.                                                                                      |
| `bearer(token, refresh?)`      | Sets `authorization: Bearer <token>`. With `refresh`, an HTTP 401 triggers one refresh and one retry.                    |
| `statusCodes(...statuses)`     | Returns the listed non-2xx statuses as a success.                                                                        |
| `parser(contentType, parseFn)` | Parses responses of that content type with `parseFn`. Adds the return type of `parseFn` to the type of `body`.           |
| `httpSignature(options)`       | Signs each request with your key, as [RFC 9421](https://www.rfc-editor.org/rfc/rfc9421) specifies.                       |
| `retry(options?)`              | Retries GET and HEAD requests after a network error, HTTP 5xx or HTTP 429. Defaults: 3 retries after 50, 100 and 200 ms. |
| `when(matcher, ...middleware)` | Runs the middleware only if `matcher` returns `true`. Matchers: `method()`, `prefix()`, `server()` or a function.        |

- In `.with(a, b)`, `b` sees the request first and the response last.
- Each `.with()` returns a new client. The original client does not change.

See [docs/middleware.md](docs/middleware.md) for the rules of each middleware.

## Multiple endpoints

A saga routes each request to one of several endpoints. Pass the saga first, then one middleware for each endpoint.

```ts
import { baseUrl, roundRobin, xtraFetch } from "xtrafetch";

const { fetch } = xtraFetch().with(
   roundRobin(),
   baseUrl("https://a.example"),
   baseUrl("https://b.example"),
);

await fetch("/items"); // https://a.example/items
await fetch("/items"); // https://b.example/items
```

| Goal                                  | Sagas                                                             |
| ------------------------------------- | ----------------------------------------------------------------- |
| Spread the load                       | `roundRobin()`, `random()`, `sticky()`, `leastBusy()`             |
| Spread the load by weight             | `weightedRoundRobin()`, `weightedRandom()`, `weightedLeastBusy()` |
| Avoid slow or failing endpoints       | `healthiest()`, `fastest()`                                       |
| Use several endpoints for one request | `failover()`, `race()`                                            |

- A request with an absolute HTTP or HTTPS URL skips the saga.
- `failover()` and `race()` use several endpoints only for GET and HEAD requests without a body. All other requests go
  to the first endpoint.

See [docs/core.md](docs/core.md#sagas) for each strategy and for custom sagas.

## Typed clients

A generator adds typed methods to `client`. Register each generator in its own `.with()` call, after the middleware that
its requests must use.

| Generator                    | Methods on `client`                                                               | Details                              |
| ---------------------------- | --------------------------------------------------------------------------------- | ------------------------------------ |
| `restApi(methods, { path })` | One method for each HTTP request. Each returns `Promise<XtraResponse<T>>`.        | [docs/rest-api.md](docs/rest-api.md) |
| `jsonRpc(methods, { path })` | One method for each JSON-RPC 2.0 procedure. Each returns a lazy `JsonRpcCall<T>`. | [docs/json-rpc.md](docs/json-rpc.md) |

The example at the top of this page uses `restApi()`. The next example uses `jsonRpc()`.

```ts
import { baseUrl, jsonRpc, jsonRpcBatch, xtraFetch } from "xtrafetch";
import { z } from "zod";

const User = z.object({ id: z.number(), name: z.string() });

const { client } = xtraFetch()
   .with(baseUrl("https://api.example.com"))
   .with(
      jsonRpc(
         {
            getUser: (id: number) => ({
               method: "users.get",
               params: [id],
               schema: User,
            }),
            getVersion: () => ({
               method: "system.version",
               schema: z.string(),
            }),
         },
         { path: "/rpc" },
      ),
   );

// One POST for one call.
const user = await client.getUser(42);

// One POST for two calls.
const [profile, version] = await jsonRpcBatch([
   client.getUser(7),
   client.getVersion(),
]);
```

To batch calls automatically, set the `autoBatch` option. See
[docs/json-rpc.md](docs/json-rpc.md#automatic-batching).

## All functions

### Client

| Function                          | Purpose                                         |
| --------------------------------- | ----------------------------------------------- |
| `xtraFetch(fetch?)`               | Create a client.                                |
| `createClient(executor, client?)` | Create a client from your own request executor. |

### Middleware

| Function                       | Purpose                                                      |
| ------------------------------ | ------------------------------------------------------------ |
| `baseUrl(base, ...inner)`      | Set the base URL.                                            |
| `headers(init)`                | Add headers.                                                 |
| `bearer(token, refresh?)`      | Add a bearer token.                                          |
| `httpSignature(options)`       | Sign requests.                                               |
| `statusCodes(...statuses)`     | Accept non-2xx statuses.                                     |
| `parser(contentType, parseFn)` | Parse a content type.                                        |
| `retry(options?)`              | Retry failed GET and HEAD requests, or the methods you list. |
| `when(matcher, ...middleware)` | Apply middleware conditionally.                              |

### Retry delays

| Function                | Purpose                                     |
| ----------------------- | ------------------------------------------- |
| `exponential(options?)` | Double the delay on each retry.             |
| `jitter(delay)`         | Pick a random time between 0 and the delay. |

### Matchers

| Function             | Purpose                          |
| -------------------- | -------------------------------- |
| `method(...methods)` | Match the HTTP method.           |
| `prefix(...paths)`   | Match the start of the URL path. |
| `server(...urls)`    | Match the scheme, host and port. |

### Sagas

| Function                      | Purpose                                                          |
| ----------------------------- | ---------------------------------------------------------------- |
| `roundRobin()`                | Use each endpoint in turn.                                       |
| `random()`                    | Pick an endpoint at random.                                      |
| `sticky(key?)`                | Send the same URL or key to the same endpoint.                   |
| `leastBusy()`                 | Pick the endpoint with the fewest requests in flight.            |
| `weightedRoundRobin(weights)` | Use endpoints in turn, in proportion to the weights.             |
| `weightedRandom(weights)`     | Pick at random, in proportion to the weights.                    |
| `weightedLeastBusy(weights)`  | Pick the lowest number of requests in flight per unit of weight. |
| `healthiest(options?)`        | Skip endpoints that failed recently.                             |
| `fastest(options?)`           | Prefer the lowest average response time.                         |
| `failover()`                  | Try endpoints in order until one succeeds.                       |
| `race()`                      | Send to all endpoints and return the first success.              |

### Typed clients

| Function                     | Purpose                                  |
| ---------------------------- | ---------------------------------------- |
| `restApi(methods, options?)` | Add REST methods to `client`.            |
| `jsonRpc(methods, options?)` | Add JSON-RPC methods to `client`.        |
| `jsonRpcBatch(calls)`        | Send several JSON-RPC calls in one POST. |

## Documentation

| Document                                 | Content                                            |
| ---------------------------------------- | -------------------------------------------------- |
| [docs/core.md](docs/core.md)             | Client, response shape, middleware contract, sagas |
| [docs/middleware.md](docs/middleware.md) | Built-in middleware and matchers                   |
| [docs/rest-api.md](docs/rest-api.md)     | REST method definitions, paths and validation      |
| [docs/json-rpc.md](docs/json-rpc.md)     | JSON-RPC method definitions, batching and errors   |
| [ARCHITECTURE.md](ARCHITECTURE.md)       | Type system, file structure and design decisions   |

## Development

Requirements: [pnpm](https://pnpm.io) 10.23.0 and [Bun](https://bun.sh). Only `pnpm fix` needs Bun.

| Command           | Action                                       |
| ----------------- | -------------------------------------------- |
| `pnpm install`    | Install the dependencies.                    |
| `pnpm test`       | Run the tests one time.                      |
| `pnpm test:watch` | Run the tests again after each change.       |
| `pnpm lint`       | Check the code with Biome.                   |
| `pnpm fix`        | Apply the Biome fixes, then check the types. |

## License

[ISC](LICENSE)
