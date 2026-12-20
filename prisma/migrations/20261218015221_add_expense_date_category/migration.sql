-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "category" TEXT NOT NULL DEFAULT 'other',
ADD COLUMN     "spentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Old expenses: use the day they were saved as the day they happened
-- (otherwise they would all get the migration's date)
UPDATE "Expense" SET "spentAt" = "createdAt";
