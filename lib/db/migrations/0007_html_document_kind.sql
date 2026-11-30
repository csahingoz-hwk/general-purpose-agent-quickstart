-- Phase 1: the `html` artifact kind.
-- "Document"."text" (the kind column) is a plain varchar; its allowed values are
-- enforced by the application (Drizzle enum on the column, zod in the document
-- API). No constraint changes are needed for 'html'; this migration records the
-- allowed set on the column so the database documents it too. Metadata only:
-- no table rewrite, no lock beyond a brief catalog update.
COMMENT ON COLUMN "Document"."text" IS 'Artifact kind: text | code | image | sheet | html';
