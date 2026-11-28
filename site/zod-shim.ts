// A stand-in for "zod" on the static site. Iris's views declare their RPC schemas with zod,
// and the site's SDK stand-in (site/sdk-shim.tsx) never validates them, so every schema here
// is one inert value: any property, any call and any chain (z.object({...}).optional().describe())
// gives it back. It saves the site about 440 KB of JavaScript.
// It has no `then`, so a schema is never mistaken for a promise.

type Schema = ((...args: unknown[]) => Schema) & { readonly [key: string]: Schema };

const target = function schema() {} as unknown as Schema;
const schema: Schema = new Proxy(target, {
  get: (_t, key) => (key === "then" ? undefined : key === Symbol.toPrimitive ? () => "[zod schema]" : schema),
  apply: () => schema,
  construct: () => schema,
});

export const z = schema;
export default schema;
