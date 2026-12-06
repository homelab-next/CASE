# What a library can add, and what it cannot yet

A library that sits beside the workbench adds to it through three calls. Each returns what it added to the rest of the same list, so nothing it
adds runs outside the checks the built-in items pass.

- `defineCommand` (`src/server/commands.ts`): a case command, run behind the request guard, the role check and the case's queue.
- `registerRoutes` (`src/server/routes.ts`): a route, answered behind the same guard and role check, after the built-in routes.
- `registerChecks` (`src/core/verify-all.ts`): a check of a case, run by `verify`, the custody chip and the load and unload of a case.

A module root that is not trusted supplies sources and pivots only (`UNTRUSTED_MAY_SUPPLY`), so a manifest kind a library adds is kept to trusted
roots unless that list is changed.

## Not done: entry types and reducers (design note)

Entry types are one union (`src/core/types.ts`) and the fold is a fixed list of reducers (`src/core/state/apply.ts`) that the page bundles and runs
too. A registry for them has to settle these first:

1. **The page folds the same code.** A reducer a library registers on the server must also be in the page's bundle, or the page and the server read
   one ledger two ways. So registration has to happen at build time, from modules the bundle names, not at run time on the server alone.
2. **Old ledgers keep their meaning.** A new reducer may read only new entry types. Changing how an existing type is read needs a rule versioned by
   something the entry or the run already records.
3. **Who may write it.** Each new type names the actors the fold reads it from, as the person-only types do (`authorityVeto`).
4. **Names.** Types are namespaced by library (`<library>.<name>`), so two libraries cannot claim one, and a type no loaded library knows is
   recorded as skipped, as an unknown type is now.
5. **Verification.** Each type that carries a claim ships its check with it, through `registerChecks`.

Nothing of this is built.
