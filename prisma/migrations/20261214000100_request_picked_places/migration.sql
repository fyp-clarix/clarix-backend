-- Request places picked on the map (2026-12-14): a request may sit at a point its requester picks, stored as a
-- Location row only that request uses. False keeps the shared public places and organization sites.
-- AlterTable
ALTER TABLE "Location" ADD COLUMN     "pickedForRequest" BOOLEAN NOT NULL DEFAULT false;
