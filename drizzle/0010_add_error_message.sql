-- Add error_message column to comics table for storing user-friendly error messages
ALTER TABLE "comics" ADD COLUMN IF NOT EXISTS "error_message" text;
