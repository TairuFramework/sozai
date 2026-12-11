import type { Context, MiddlewareHandler } from 'hono'
import { routePath } from 'hono/route'

const routes = new WeakMap<Context, string>()

export function getRoutePath(c: Context): string {
  return routes.get(c) ?? routePath(c)
}

export const recordRoute: MiddlewareHandler = (c, next) => {
  routes.set(c, routePath(c))
  return next()
}
