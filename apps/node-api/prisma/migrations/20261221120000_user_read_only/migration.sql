-- Read-only accounts (the public demo admin): they can sign in and view
-- everything their role allows, but the API refuses their changes.
ALTER TABLE "User" ADD COLUMN "readOnly" BOOLEAN NOT NULL DEFAULT false;
