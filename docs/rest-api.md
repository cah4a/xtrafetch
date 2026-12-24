# REST API

Use `restApi(methods, options?)` to add typed HTTP methods to `client`.
Register it after the middleware that routes or authenticates the requests.

```ts
import { baseUrl, restApi, xtraFetch } from "xtrafetch";
import { z } from "zod";

const User = z.object({ id: z.number(), name: z.string() });
const methods = {
   getUser: (id: number) => ({
      method: "GET",
      path: `/users/${id}`,
      schema: User,
   }),
   createUser: (name: string) => ({
      method: "POST",
      path: "/users",
      body: { name },
      schema: User,
   }),
};

const { client } = xtraFetch()
   .with(baseUrl("https://api.example.com/v1"))
   .with(restApi(methods, { path: "/api" }));

const user = await client.getUser(42);
if (user.success) {
   console.log(user.body.name);
}
```

## Paths

The `path` option prefixes each method's path. It defaults to `""`.
Use `restApi(methods)` if the methods already include the full path.

| Call                        | Request                                       |
| --------------------------- | --------------------------------------------- |
| `client.getUser(42)`        | `GET https://api.example.com/v1/api/users/42` |
| `client.createUser("John")` | `POST https://api.example.com/v1/api/users`   |

- A leading slash on the method path keeps the prefix. A trailing slash on the prefix is optional.
- An absolute HTTP or HTTPS method URL bypasses the prefix and `baseUrl()`.
- The prefix applies only to this registration. Other generators and direct `fetch()` calls keep their own paths.
- For [JSON-RPC](json-rpc.md), the same `path` option specifies one endpoint for all methods.

## Methods

Each key names a client method. The function defines its arguments and returns
the request configuration.
If you define a function inline in `restApi()`, give default parameters an
explicit type, such as `page: number = 1`.

| Field    | Purpose                                                                                                                      |
| -------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `method` | HTTP method                                                                                                                  |
| `path`   | Request path, including query parameters, or absolute URL                                                                    |
| `body`   | Data to send as JSON, including `null`, `0` and `false`. Omit it to send no body. Sent with `Content-Type: application/json` |
| `schema` | Optional Standard Schema for the response body                                                                               |

Each method returns a `Promise<XtraResponse<T>>`. Check `success` before reading `body`.

- HTTP and network errors pass through unchanged.
- If validation fails, `success` is `false`, `error` contains `{ type: "validation", issues }` and `body` is `null`.
- On success, `body` contains the schema output. Without a schema, `body` has type `unknown`.
