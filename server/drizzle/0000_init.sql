CREATE TABLE "images" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"object_key" text NOT NULL,
	"filename" text NOT NULL,
	"content_type" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"uploader_uid" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "images_object_key_unique" UNIQUE("object_key"),
	CONSTRAINT "images_filename_check" CHECK ("images"."filename" ~ '^[A-Za-z0-9_.-]{1,200}$'),
	CONSTRAINT "images_content_type_check" CHECK ("images"."content_type" IN ('image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp')),
	CONSTRAINT "images_size_check" CHECK ("images"."width" > 0 AND "images"."height" > 0)
);
--> statement-breakpoint
CREATE TABLE "user_profiles" (
	"uid" text PRIMARY KEY NOT NULL,
	"display_name" text,
	"cursor_color" text,
	"tp_y" integer,
	"bookmarks" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"views" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_profiles_cursor_color_check" CHECK ("user_profiles"."cursor_color" ~ '^#[0-9a-f]{6}$'),
	CONSTRAINT "user_profiles_json_check" CHECK (jsonb_typeof("user_profiles"."bookmarks") = 'object' AND jsonb_typeof("user_profiles"."views") = 'object')
);
--> statement-breakpoint
ALTER TABLE "user_profiles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "workspaces" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"image_id" uuid,
	"maps_w" integer NOT NULL,
	"maps_h" integer NOT NULL,
	"fit" text NOT NULL,
	"algo" text NOT NULL,
	"start_x" integer NOT NULL,
	"start_y" integer NOT NULL,
	"col_size" double precision NOT NULL,
	"prefs" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"done" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"skip" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"owner_uid" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspaces_name_check" CHECK (char_length("workspaces"."name") BETWEEN 1 AND 200),
	CONSTRAINT "workspaces_maps_check" CHECK ("workspaces"."maps_w" BETWEEN 1 AND 32 AND "workspaces"."maps_h" BETWEEN 1 AND 32),
	CONSTRAINT "workspaces_fit_check" CHECK ("workspaces"."fit" IN ('contain', 'cover', 'stretch')),
	CONSTRAINT "workspaces_algo_check" CHECK ("workspaces"."algo" IN ('fs', 'ordered', 'none')),
	CONSTRAINT "workspaces_col_size_check" CHECK ("workspaces"."col_size" > 0 AND "workspaces"."col_size" <= 10),
	CONSTRAINT "workspaces_json_check" CHECK (jsonb_typeof("workspaces"."prefs") = 'object' AND jsonb_typeof("workspaces"."done") = 'array' AND jsonb_typeof("workspaces"."skip") = 'array'),
	CONSTRAINT "workspaces_revision_check" CHECK ("workspaces"."revision" > 0)
);
--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_image_id_images_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."images"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspaces_image_id_idx" ON "workspaces" USING btree ("image_id");--> statement-breakpoint
CREATE POLICY "user_profiles_own_row" ON "user_profiles" AS PERMISSIVE FOR ALL TO public USING (uid = NULLIF(current_setting('app.uid', true), '')) WITH CHECK (uid = NULLIF(current_setting('app.uid', true), ''));