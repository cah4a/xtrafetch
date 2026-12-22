# JSON-RPC

Use `jsonRpc(methods, options?)` to add JSON-RPC 2.0 methods to `client`.
Register it after the middleware that routes or authenticates the requests.

```ts
import { baseUrl, jsonRpc, jsonRpcBatch, xtraFetch } from "xtrafetch";
import { z } from "zod";

const User = z.object({ id: z.number(), name: z.string() });
const methods = {
   getUser: (id: number) => ({
      method: "users.get",
      params: [id],
      schema: User,
   }),
   findUsers(query: string, limit = 10) {
      return {
         method: "users.search",
         params: { query, limit },
         schema: z.array(User),
      };
   },
   getVersion: () => ({ method: "system.version", schema: z.string() }),
};

const api = xtraFetch().with(baseUrl("https://api.example.com"));
const { client } = api.with(jsonRpc(methods, { path: "/rpc" }));

const user = await client.getUser(42);
const users = await client.findUsers("John");
const version = await client.getVersion();

if (user.error === null) {
   console.log(user.body.name);
}
```

The first call sends a POST to `https://api.example.com/rpc` with this JSON body.

```json
{ "jsonrpc": "2.0", "method": "users.get", "params": [42], "id": 1 }
```

## Methods

Each key names a client method. Its function takes the client arguments and
returns the request definition. Validate or convert inputs in that function.

In the separate `methods` object above, TypeScript infers that `limit` is an
optional number. If you define the function inline in `jsonRpc()`, write
`limit: number = 10` to keep that type.

| Field    | Purpose                                                                                                                                  |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `method` | Name of the remote procedure                                                                                                             |
| `params` | Array for positional parameters or object for named parameters. Omit this field for a call without parameters.                           |
| `schema` | Optional Standard Schema that validates the reply's `result` and determines the type of `body`. Without a schema, the type is `unknown`. |

Each method returns a lazy `JsonRpcCall<T>`. The first `await`, `.then()` or
`jsonRpcBatch()` starts the call. Further uses share the same response.

## Options

| Option      | Default               | Purpose                                                                               |
| ----------- | --------------------- | ------------------------------------------------------------------------------------- |
| `path`      | `""`                  | Send all calls in this registration to this path or absolute URL.                     |
| `id`        | Counter starting at 1 | Return a string or finite number for each request. IDs must be unique within a batch. |
| `autoBatch` | Disabled              | Group calls by time and size.                                                         |

The path joins with `baseUrl()`. If the base URL already includes the endpoint,
use `jsonRpc(methods)`. For [REST methods](rest-api.md), `path` prefixes each method's path.

Each registration has its own default counter. To supply your own IDs, pass a function.

```ts
let nextId = 0;
const custom = api.with(
   jsonRpc(methods, { path: "/rpc", id: () => `request-${++nextId}` }),
);
```

## Batching

By default, `Promise.all()` starts each call as a separate HTTP request.
Use `jsonRpcBatch()` to send calls in one POST.

```ts
const [profile, serverVersion] = await jsonRpcBatch([
   client.getUser(42),
   client.getVersion(),
]);
```

The client matches replies by ID and returns a typed tuple in call order.
Only valid, unstarted calls go into the request. An empty batch sends nothing.

Use calls from the same `.with(jsonRpc(...))` registration. Mixing registrations
rejects the batch with a `TypeError` before it starts any call.

### Automatic batching

```ts
const batched = api.with(
   jsonRpc(methods, {
      path: "/rpc",
      autoBatch: { window: 10, maxSize: 50 },
   }),
);

const [account, release] = await Promise.all([
   batched.client.getUser(42),
   batched.client.getVersion(),
]);
```

The first call starts a timer. The queue sends a batch when the timer expires
or the queue reaches `maxSize`, whichever comes first.

- Set `window` to a finite, non-negative number of milliseconds. Use `0` to flush on the next microtask.
- Set `maxSize` to a positive integer.
- Explicit batches bypass the queue. Both kinds of batch use a JSON array, even for one call.

Each batch goes through the middleware as one POST. For a relative path,
`roundRobin()` selects one endpoint for the batch. An absolute HTTP or HTTPS URL
bypasses saga routing. `failover()` and `race()` send POST requests to the first endpoint only.

## Errors

Check `response.error` before reading `response.body`. A successful result can be `null`.

| Failure                                                                             | Value of `error`                            |
| ----------------------------------------------------------------------------------- | ------------------------------------------- |
| Invalid result                                                                      | `{ type: "validation", issues }`            |
| Remote procedure error                                                              | `{ type: "jsonrpc", code, message, data? }` |
| HTTP error                                                                          | `{ status, body }`                          |
| Method throws, request fails, reply is invalid or reply ID is missing or duplicated | `Error`                                     |

If the request fails or the server returns a single JSON-RPC error for the entire
batch, each call in that request receives the same error.
