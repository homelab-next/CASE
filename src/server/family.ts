// The family reads: GET only, behind the same request guard and role check as every read. What a module printed is read by src/family/ and comes out
// as CASE's own text-only shape (src/family/wire.ts); a route here only chooses which module and which listed item. No command, no POST, no entry:
// a read of a module writes nothing in the workbench.
import { json, refused, decoded } from "./routes";
import type { Route } from "./routes";
import { isPlainToken } from "../family/text";
import type { FamilyReader } from "../family/service";
import { TILE_MODULES } from "../family/tokens";

const hasScreen = (token: string): boolean => TILE_MODULES.some((m) => m.token === token);

export function familyRoutes(reader: FamilyReader): Route[] {
  return [
    {
      method: "GET", path: /^\/api\/family\/modules$/, needs: { read: "family" }, kind: "api",
      // "Ask again" is a read that drops what was held; it writes nothing
      handle: async ({ url }) => {
        if (url.searchParams.get("again") === "1") reader.again();
        return json(200, await reader.modulesView());
      },
    },
    {
      method: "GET", path: /^\/api\/family\/([a-z0-9]{1,16})\/list$/, needs: { read: "family" }, kind: "api",
      handle: async ({ params, url }) => {
        const token = params[0]!;
        if (!hasScreen(token)) return refused(404, "there is no screen for this module yet");
        if (url.searchParams.get("again") === "1") reader.again();
        return json(200, await reader.list(token));
      },
    },
    {
      method: "GET", path: /^\/api\/family\/([a-z0-9]{1,16})\/item\/([^/]+)$/, needs: { read: "family" }, kind: "api",
      handle: async ({ params, url }) => {
        const token = params[0]!;
        if (!hasScreen(token)) return refused(404, "there is no screen for this module yet");
        const id = decoded(params[1]!);
        const section = url.searchParams.get("section");
        const platform = url.searchParams.get("platform");
        if (id === null || !isPlainToken(id) || (section !== null && !isPlainToken(section)) || (platform !== null && !isPlainToken(platform))) return refused(400, "the item, section or platform name is not valid");
        return json(200, await reader.item(token, id, section, platform));
      },
    },
  ];
}
