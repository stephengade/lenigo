CREATE TYPE "public"."domain_status" AS ENUM('PENDING', 'ACTIVE');--> statement-breakpoint
CREATE TABLE "community_domains" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"community_id" uuid NOT NULL,
	"hostname" text NOT NULL,
	"status" "domain_status" DEFAULT 'PENDING' NOT NULL,
	"records" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"last_error" text,
	"failed_checks" integer DEFAULT 0 NOT NULL,
	"last_checked_at" timestamp with time zone,
	"verified_at" timestamp with time zone,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "community_domains" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "community_domains" ADD CONSTRAINT "community_domains_community_id_communities_id_fk" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community_domains" ADD CONSTRAINT "community_domains_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "community_domains_hostname_key" ON "community_domains" USING btree ("hostname");--> statement-breakpoint
CREATE UNIQUE INDEX "community_domains_community_key" ON "community_domains" USING btree ("community_id");