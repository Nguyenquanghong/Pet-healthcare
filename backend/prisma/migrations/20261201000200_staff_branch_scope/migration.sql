-- M2.2 multi-branch: the branches a staff member or doctor works at. Empty (the default, and every
-- existing account) means the whole chain, so nobody loses access by this migration. Admins and owners
-- are never scoped (the assignment API refuses them). The ids are branches slugs; an array cannot hold a
-- foreign key, so the assignment API checks that each branch exists.
ALTER TABLE "users" ADD COLUMN "branch_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "users" ADD CONSTRAINT "users_branch_ids_size_check" CHECK (cardinality("branch_ids") <= 50);
