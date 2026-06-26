-- AlterEnum
BEGIN;
CREATE TYPE "Sport_new" AS ENUM ('TENNIS', 'PADEL');
ALTER TABLE "Match" ALTER COLUMN "sport" TYPE "Sport_new" USING ("sport"::text::"Sport_new");
ALTER TABLE "PlayerStats" ALTER COLUMN "sport" TYPE "Sport_new" USING ("sport"::text::"Sport_new");
ALTER TYPE "Sport" RENAME TO "Sport_old";
ALTER TYPE "Sport_new" RENAME TO "Sport";
DROP TYPE "public"."Sport_old";
COMMIT;

-- AlterTable
ALTER TABLE "Match" ADD COLUMN     "isPrivate" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "shareCode" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "avatar" TEXT,
ADD COLUMN     "googleId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "User_googleId_key" ON "User"("googleId");
