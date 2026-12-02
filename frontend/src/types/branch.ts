import type { ApiSchemas } from "./generated/api";

// Multi-branch: generated from the OpenAPI contract (types/generated/api.ts).
export type Branch = ApiSchemas["Branch"];
export type BranchInput = ApiSchemas["BranchInput"];
export type BranchPatch = ApiSchemas["BranchPatch"];
export type BranchOption = Pick<Branch, "id" | "name">;

export const MAIN_BRANCH_ID = "main";
// Shown while GET /branches loads, fails or answers empty, so booking never waits on it.
export const FALLBACK_BRANCHES: BranchOption[] = [{ id: MAIN_BRANCH_ID, name: "Nippon Pet Care — Cơ sở chính" }];
