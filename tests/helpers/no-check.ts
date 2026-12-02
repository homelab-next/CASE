// The ONLY way a test enters an action in a store without a case behind the source: an explicit, named "no source proof" check. It is exported from tests/helpers and nowhere in src (a test holds that no file of src imports from tests/),
// so a production call of `ActionStore.enter` cannot reach it. A test that uses it is a test of the store alone; the source's proof is tested in actstore-source.
import type { SourceCheck } from "../../src/core/actstore";

export const NO_CHECK: SourceCheck = () => null;
