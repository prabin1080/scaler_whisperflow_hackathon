CREATE TABLE "attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"question_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"attempt_no" integer DEFAULT 1 NOT NULL,
	"client_id" text,
	"audio_path" text,
	"mime" text,
	"duration_ms" integer,
	"clip_start_ms" integer,
	"clip_end_ms" integer,
	"track" text DEFAULT 'candidate' NOT NULL,
	"words" jsonb,
	"transcript" text,
	"metrics" jsonb,
	"stt_provider" text,
	"fillers_preserved" boolean,
	"interrupted" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'uploaded' NOT NULL,
	"analysis" jsonb,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "feedback_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"attempt_id" uuid,
	"session_id" uuid NOT NULL,
	"source" text NOT NULL,
	"kind" text DEFAULT 'issue' NOT NULL,
	"dimension" text NOT NULL,
	"tag" text NOT NULL,
	"severity" text DEFAULT 'medium' NOT NULL,
	"quote" text NOT NULL,
	"start_ms" integer NOT NULL,
	"end_ms" integer NOT NULL,
	"speaker" text,
	"why" text NOT NULL,
	"fix" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "questions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"parent_question_id" uuid,
	"kind" text NOT NULL,
	"intent" text,
	"text" text NOT NULL,
	"tts_path" text,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text DEFAULT 'demo' NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'setup' NOT NULL,
	"config" jsonb NOT NULL,
	"result" jsonb,
	"is_demo" boolean DEFAULT false NOT NULL,
	"interviewer_audio_deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "attempts" ADD CONSTRAINT "attempts_question_id_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attempts" ADD CONSTRAINT "attempts_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback_items" ADD CONSTRAINT "feedback_items_attempt_id_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."attempts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback_items" ADD CONSTRAINT "feedback_items_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "questions" ADD CONSTRAINT "questions_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "attempts_client_id_uq" ON "attempts" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "attempts_question_idx" ON "attempts" USING btree ("question_id","attempt_no");--> statement-breakpoint
CREATE INDEX "feedback_tag_session_idx" ON "feedback_items" USING btree ("tag","session_id");--> statement-breakpoint
CREATE INDEX "feedback_attempt_idx" ON "feedback_items" USING btree ("attempt_id");--> statement-breakpoint
CREATE INDEX "questions_session_idx" ON "questions" USING btree ("session_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "questions_one_child_per_parent" ON "questions" USING btree ("parent_question_id") WHERE "questions"."parent_question_id" is not null;--> statement-breakpoint
CREATE INDEX "sessions_user_created_idx" ON "sessions" USING btree ("user_id","created_at");