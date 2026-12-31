CREATE TABLE "allowed_editors" (
	"email" text PRIMARY KEY NOT NULL,
	"role" text NOT NULL,
	"uid" text,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "allowed_editors_email_check" CHECK ("allowed_editors"."email" = lower("allowed_editors"."email") AND "allowed_editors"."email" ~ '^[^[:space:]@]+@[^[:space:]@]+$' AND char_length("allowed_editors"."email") <= 254),
	CONSTRAINT "allowed_editors_role_check" CHECK ("allowed_editors"."role" IN ('editor', 'admin')),
	CONSTRAINT "allowed_editors_uid_check" CHECK ("allowed_editors"."uid" <> ''),
	CONSTRAINT "allowed_editors_note_check" CHECK (char_length("allowed_editors"."note") <= 500)
);
--> statement-breakpoint
-- The roles are named after the database (ops db/README.md): mappainter_api and so on in production.
-- Named here, and not left to the default privileges, because this table decides who may write.
DO $$
DECLARE db text := current_database();
BEGIN
	EXECUTE format('REVOKE ALL ON "public"."allowed_editors" FROM PUBLIC, %I, %I, %I', db || '_api', db || '_ro', db || '_pipeline');
	EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON "public"."allowed_editors" TO %I', db || '_api');
	EXECUTE format('GRANT SELECT ON "public"."allowed_editors" TO %I', db || '_ro');
END
$$;
