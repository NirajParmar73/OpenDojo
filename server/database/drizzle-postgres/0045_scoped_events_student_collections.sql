CREATE TABLE "fee_collections" (
	"id" serial PRIMARY KEY NOT NULL,
	"organization_id" integer NOT NULL,
	"student_id" integer NOT NULL,
	"receipt_number" text NOT NULL,
	"request_key" text NOT NULL,
	"amount" integer NOT NULL,
	"method" text NOT NULL,
	"received_on" text NOT NULL,
	"reference" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"allocations" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fee_collections_receipt_number_unique" UNIQUE("receipt_number"),
	CONSTRAINT "fee_collections_amount_check" CHECK ("fee_collections"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "student_charge_revisions" (
	"id" serial PRIMARY KEY NOT NULL,
	"charge_id" integer NOT NULL,
	"version" integer NOT NULL,
	"label" text NOT NULL,
	"amount" integer NOT NULL,
	"reason" text NOT NULL,
	"actor_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "student_fee_charges" (
	"id" serial PRIMARY KEY NOT NULL,
	"organization_id" integer NOT NULL,
	"student_id" integer NOT NULL,
	"type" text NOT NULL,
	"label" text NOT NULL,
	"amount" integer NOT NULL,
	"fee_plan_id" integer,
	"event_booking_id" integer,
	"source_payment_id" integer,
	"source_collection_id" integer,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "student_fee_charges_amount_check" CHECK ("student_fee_charges"."amount" >= 0)
);
--> statement-breakpoint
ALTER TABLE "camp_events" ADD COLUMN "scope_node_id" integer;--> statement-breakpoint
ALTER TABLE "camp_events" ADD COLUMN "scope_dojo_id" integer;--> statement-breakpoint
ALTER TABLE "fee_plans" ADD COLUMN "category" text DEFAULT 'tuition' NOT NULL;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "collection_id" integer;--> statement-breakpoint
ALTER TABLE "fee_collections" ADD CONSTRAINT "fee_collections_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_collections" ADD CONSTRAINT "fee_collections_student_id_students_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."students"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_collections" ADD CONSTRAINT "fee_collections_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_charge_revisions" ADD CONSTRAINT "student_charge_revisions_charge_id_student_fee_charges_id_fk" FOREIGN KEY ("charge_id") REFERENCES "public"."student_fee_charges"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_charge_revisions" ADD CONSTRAINT "student_charge_revisions_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_fee_charges" ADD CONSTRAINT "student_fee_charges_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_fee_charges" ADD CONSTRAINT "student_fee_charges_student_id_students_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."students"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_fee_charges" ADD CONSTRAINT "student_fee_charges_fee_plan_id_fee_plans_id_fk" FOREIGN KEY ("fee_plan_id") REFERENCES "public"."fee_plans"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_fee_charges" ADD CONSTRAINT "student_fee_charges_event_booking_id_event_bookings_id_fk" FOREIGN KEY ("event_booking_id") REFERENCES "public"."event_bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_fee_charges" ADD CONSTRAINT "student_fee_charges_source_payment_id_payments_id_fk" FOREIGN KEY ("source_payment_id") REFERENCES "public"."payments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_fee_charges" ADD CONSTRAINT "student_fee_charges_source_collection_id_fee_collections_id_fk" FOREIGN KEY ("source_collection_id") REFERENCES "public"."fee_collections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_fee_charges" ADD CONSTRAINT "student_fee_charges_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "fee_collections_request_idx" ON "fee_collections" USING btree ("organization_id","request_key");--> statement-breakpoint
CREATE INDEX "fee_collections_student_idx" ON "fee_collections" USING btree ("student_id");--> statement-breakpoint
CREATE UNIQUE INDEX "student_charge_revisions_version_idx" ON "student_charge_revisions" USING btree ("charge_id","version");--> statement-breakpoint
CREATE INDEX "student_fee_charges_student_idx" ON "student_fee_charges" USING btree ("student_id");--> statement-breakpoint
CREATE UNIQUE INDEX "student_fee_charges_booking_idx" ON "student_fee_charges" USING btree ("event_booking_id") WHERE "student_fee_charges"."event_booking_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "camp_events" ADD CONSTRAINT "camp_events_scope_node_id_hierarchy_nodes_id_fk" FOREIGN KEY ("scope_node_id") REFERENCES "public"."hierarchy_nodes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "camp_events" ADD CONSTRAINT "camp_events_scope_dojo_id_dojos_id_fk" FOREIGN KEY ("scope_dojo_id") REFERENCES "public"."dojos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_collection_id_fee_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."fee_collections"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "camp_events" ALTER CONSTRAINT "camp_events_scope_node_id_hierarchy_nodes_id_fk" DEFERRABLE INITIALLY DEFERRED;

--> statement-breakpoint
ALTER TABLE "camp_events" ALTER CONSTRAINT "camp_events_scope_dojo_id_dojos_id_fk" DEFERRABLE INITIALLY DEFERRED;

--> statement-breakpoint
ALTER TABLE "payments" ALTER CONSTRAINT "payments_collection_id_fee_collections_id_fk" DEFERRABLE INITIALLY DEFERRED;

--> statement-breakpoint
ALTER TABLE "student_fee_charges" ALTER CONSTRAINT "student_fee_charges_event_booking_id_event_bookings_id_fk" DEFERRABLE INITIALLY DEFERRED;
