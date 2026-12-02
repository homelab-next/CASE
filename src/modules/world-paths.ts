// Where a setup's two lakes are (slice 25): the world lake the analyst's connector reads, and the pristine one in the truth folder. Paths only: nothing here reads either lake or the effect table.
import { join } from "node:path";

export const BASE_LAKE = join("truth", "lake-base.sqlite");
export const WORLD_LAKE = "lake.sqlite";
export const worldPaths = (dir: string): { base: string; world: string } => ({ base: join(dir, BASE_LAKE), world: join(dir, WORLD_LAKE) });
