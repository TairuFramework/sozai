import type { AnyPluginName, HTTPPlugin, PluginContext, PluginName } from './types.js'

export function pluginName<Exports>(): <Name extends string>(
  name: Name,
) => PluginName<Name, Exports> {
  return <Name extends string>(name: Name) => name as PluginName<Name, Exports>
}

export function definePlugin<
  Name extends string,
  Exports,
  const Deps extends ReadonlyArray<AnyPluginName> = [],
>(plugin: {
  name: PluginName<Name, Exports> | Name
  dependsOn?: Deps
  setup(ctx: PluginContext<Deps>): Exports | Promise<Exports>
}): HTTPPlugin<Name, Exports, Deps> {
  return {
    name: plugin.name as PluginName<Name, Exports>,
    dependsOn: plugin.dependsOn ?? ([] as unknown as Deps),
    setup: plugin.setup,
  }
}
