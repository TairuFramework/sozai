---
"@sozai/http-server": minor
---

Breaking: the `hono` peer range is now `^5.0.0`; Hono 4 is no longer supported. A handler that throws a non-Error value now gets the 500 JSON response. Request spans keep the matched route in their name and `http.route`.

Plugins can read the route that handled a request with `ctx.routePath(c)`.
