import { Router } from "express";
import { authenticate } from "../middleware/auth.middleware";
import {
  addExpense,
  addSettlement,
  editExpense,
  getExpense,
  getAllExpenses,
  getBalances,
  getRecent,
  listGroupBalances,
  listGroupExpenses,
  listGroupSettlements,
  removeExpense,
  removeSettlement,
} from "../controllers/expense.controller";


const router = Router();

// Create an expense in a group  ->  POST /api/groups/:groupId/expenses
router.post("/:groupId/expenses", authenticate, addExpense);

// All expenses of one group  ->  GET /api/groups/:groupId/expenses
router.get("/:groupId/expenses", authenticate, listGroupExpenses);

// Every member's balance in one group  ->  GET /api/groups/:groupId/balances
router.get("/:groupId/balances", authenticate, listGroupBalances);

// Settle up: I pay a member back  ->  POST /api/groups/:groupId/settlements
router.post("/:groupId/settlements", authenticate, addSettlement);

// Payment history of one group  ->  GET /api/groups/:groupId/settlements
router.get("/:groupId/settlements", authenticate, listGroupSettlements);

// Undo a payment (only the payer)  ->  DELETE /api/groups/:groupId/settlements/:settlementId
router.delete("/:groupId/settlements/:settlementId", authenticate, removeSettlement);

export default router;

// Routes under /api/expenses
export const expenseListRouter = Router();

// All expenses from all my groups  ->  GET /api/expenses
expenseListRouter.get("/", authenticate, getAllExpenses);

// Latest expenses from all my groups  ->  GET /api/expenses/recent
expenseListRouter.get("/recent", authenticate, getRecent);

// My balances in all groups  ->  GET /api/expenses/balances
expenseListRouter.get("/balances", authenticate, getBalances);

// One expense (for the Edit page)  ->  GET /api/expenses/:expenseId
// Must stay BELOW "/recent" and "/balances", or Express would treat "recent" as an expenseId
expenseListRouter.get("/:expenseId", authenticate, getExpense);

// Edit an expense (only the payer)  ->  PUT /api/expenses/:expenseId
expenseListRouter.put("/:expenseId", authenticate, editExpense);

// Delete an expense (only the payer)  ->  DELETE /api/expenses/:expenseId
expenseListRouter.delete("/:expenseId", authenticate, removeExpense);
