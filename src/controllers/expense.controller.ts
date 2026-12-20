
import type { Request, Response } from "express";
import {
  createExpense,
  createSettlement,
  deleteExpense,
  deleteSettlement,
  getExpenseById,
  getGroupBalances,
  getGroupExpenses,
  getGroupSettlements,
  getMyBalances,
  getRecentExpenses,
  updateExpense,
  type CustomSplit,
  EXPENSE_CATEGORIES,
} from "../services/expense.service";

// Check the custom split shape: an array of { userId: string, amount: number | string }
// Used by addExpense and editExpense.
const isValidSplitsShape = (splits: unknown): splits is CustomSplit[] =>
  Array.isArray(splits) &&
  splits.every(
    (split) =>
      typeof split?.userId === "string" &&
      (typeof split?.amount === "number" || typeof split?.amount === "string")
  );

// Turn the custom split errors from the service into a 400 message (or null if it's another error)
const customSplitErrorMessage = (code: string) => {
  switch (code) {
    case "INVALID_SPLITS":
      return "Add at least one person, and each person only once";
    case "SPLIT_USER_NOT_MEMBER":
      return "Everyone in the split must belong to this group";
    case "SPLITS_TOTAL_MISMATCH":
      return "The split amounts must add up to the total";
    // Not about splits, but also a 400 shared by add and edit
    case "INVALID_DATE":
      return "Date must be a real day (YYYY-MM-DD) and not in the future";
    case "INVALID_CATEGORY":
      return `Category must be one of: ${EXPENSE_CATEGORIES.join(", ")}`;
    default:
      return null;
  }
};

export const addExpense = async (req: Request, res: Response) => {
  try {
    // Get logged-in user ID from JWT middleware
    const currentUserId = res.locals.userId;

    // Get group ID from URL
    const groupId = req.params.groupId;

    // Get expense details from request body
    // splits is optional: [{ userId, amount }] for a custom split
    // date ("2026-12-18") and category ("food") are optional too
    const { description, amount, paidById, splits, date, category } = req.body ?? {};

    // Check authentication
    if (typeof currentUserId !== "string") {
      return res.status(401).json({
        message: "Authentication required",
      });
    }

    // Validate group ID
    if (typeof groupId !== "string" || !groupId.trim()) {
      return res.status(400).json({
        message: "Group ID is required",
      });
    }

    // Validate description
    if (typeof description !== "string" || !description.trim()) {
      return res.status(400).json({
        message: "Description is required",
      });
    }

    // Validate amount
    if (
      typeof amount !== "number" ||
      !Number.isFinite(amount) ||
      amount <= 0
    ) {
      return res.status(400).json({
        message: "Amount must be a positive number",
      });
    }

    // Validate payer ID
    if (typeof paidById !== "string" || !paidById.trim()) {
      return res.status(400).json({
        message: "Payer ID is required",
      });
    }

    // Validate the custom split shape (if sent)
    if (splits !== undefined && !isValidSplitsShape(splits)) {
      return res.status(400).json({
        message: "Splits must be a list of { userId, amount }",
      });
    }

    // Call expense service (splits undefined -> equal split)
    const expense = await createExpense(
      groupId,
      paidById,
      description,
      amount,
      currentUserId,
      splits,
      { date, category } // checked in the service
    );

    return res.status(201).json({
      message: "Expense created successfully",
      expense,
    });
  } catch (error) {
    if (error instanceof Error) {
      switch (error.message) {
        case "GROUP_NOT_FOUND":
          return res.status(404).json({
            message: "Group not found",
          });

        case "NOT_GROUP_MEMBER":
          return res.status(403).json({
            message: "You are not a member of this group",
          });

        case "PAYER_NOT_GROUP_MEMBER":
          return res.status(400).json({
            message: "Payer must belong to this group",
          });

        case "INVALID_DESCRIPTION":
          return res.status(400).json({
            message: "Invalid expense description",
          });

        case "INVALID_AMOUNT":
          return res.status(400).json({
            message: "Invalid expense amount",
          });

        case "NO_GROUP_MEMBERS":
          return res.status(400).json({
            message: "Group has no members",
          });

      }

      const splitMessage = customSplitErrorMessage(error.message);
      if (splitMessage) {
        return res.status(400).json({ message: splitMessage });
      }
    }

    console.error("Create expense error:", error);

    return res.status(500).json({
      message: "Failed to create expense",
    });
  }
};


export const getRecent = async (req: Request, res: Response) => {
  try {
    // Get logged-in user ID from JWT middleware
    const userId = res.locals.userId;

    if (typeof userId !== "string") {
      return res.status(401).json({ message: "Authentication required" });
    }

    const expenses = await getRecentExpenses(userId, 5); // only the latest 5

    return res.status(200).json({
      message: "Recent expenses retrieved successfully",
      expenses,
    });
  } catch (error) {
    console.error("Get recent expenses error:", error);
    return res.status(500).json({ message: "Failed to fetch recent expenses" });
  }
};
export const getBalances = async (req: Request, res: Response) => {
  try {
    // Get logged-in user ID from JWT middleware
    const userId = res.locals.userId;

    if (typeof userId !== "string") {
      return res.status(401).json({ message: "Authentication required" });
    }

    const balances = await getMyBalances(userId);

    return res.status(200).json({
      message: "Balances retrieved successfully",
      ...balances, // groups, toPay, toReceive, netBalance
    });
  } catch (error) {
    console.error("Get balances error:", error);
    return res.status(500).json({ message: "Failed to fetch balances" });
  }
};

// All expenses of one group  ->  GET /api/groups/:groupId/expenses
export const listGroupExpenses = async (req: Request, res: Response) => {
  try {
    const userId = res.locals.userId;
    const groupId = req.params.groupId;

    if (typeof userId !== "string") {
      return res.status(401).json({ message: "Authentication required" });
    }

    if (typeof groupId !== "string" || !groupId.trim()) {
      return res.status(400).json({ message: "Group ID is required" });
    }

    const expenses = await getGroupExpenses(groupId, userId);

    return res.status(200).json({
      message: "Group expenses retrieved successfully",
      expenses,
    });
  } catch (error) {
    // Thrown by ensureGroupMember when the user is not in this group
    if (error instanceof Error && error.message === "GROUP_ACCESS_DENIED") {
      return res.status(403).json({ message: "You are not a member of this group" });
    }

    console.error("Get group expenses error:", error);
    return res.status(500).json({ message: "Failed to fetch group expenses" });
  }
};

// Every member's balance in one group  ->  GET /api/groups/:groupId/balances
export const listGroupBalances = async (req: Request, res: Response) => {
  try {
    const userId = res.locals.userId;
    const groupId = req.params.groupId;

    if (typeof userId !== "string") {
      return res.status(401).json({ message: "Authentication required" });
    }

    if (typeof groupId !== "string" || !groupId.trim()) {
      return res.status(400).json({ message: "Group ID is required" });
    }

    const balances = await getGroupBalances(groupId, userId);

    return res.status(200).json({
      message: "Group balances retrieved successfully",
      balances,
    });
  } catch (error) {
    if (error instanceof Error && error.message === "GROUP_ACCESS_DENIED") {
      return res.status(403).json({ message: "You are not a member of this group" });
    }

    console.error("Get group balances error:", error);
    return res.status(500).json({ message: "Failed to fetch group balances" });
  }
};

// Delete one expense (only the person who paid it)  ->  DELETE /api/expenses/:expenseId
export const removeExpense = async (req: Request, res: Response) => {
  try {
    const userId = res.locals.userId;
    const expenseId = req.params.expenseId;

    if (typeof userId !== "string") {
      return res.status(401).json({ message: "Authentication required" });
    }

    if (typeof expenseId !== "string" || !expenseId.trim()) {
      return res.status(400).json({ message: "Expense ID is required" });
    }

    await deleteExpense(expenseId, userId);

    return res.status(200).json({ message: "Expense deleted successfully" });
  } catch (error) {
    if (error instanceof Error) {
      switch (error.message) {
        case "EXPENSE_NOT_FOUND":
          return res.status(404).json({ message: "Expense not found" });

        case "NOT_EXPENSE_PAYER":
          return res.status(403).json({ message: "Only the person who paid can delete this expense" });
      }
    }

    console.error("Delete expense error:", error);
    return res.status(500).json({ message: "Failed to delete expense" });
  }
};

// All expenses from all my groups  ->  GET /api/expenses
export const getAllExpenses = async (req: Request, res: Response) => {
  try {
    const userId = res.locals.userId;

    if (typeof userId !== "string") {
      return res.status(401).json({ message: "Authentication required" });
    }

    const expenses = await getRecentExpenses(userId); // no limit = all

    return res.status(200).json({
      message: "Expenses retrieved successfully",
      expenses,
    });
  } catch (error) {
    console.error("Get all expenses error:", error);
    return res.status(500).json({ message: "Failed to fetch expenses" });
  }
};

// Settle up: I pay another member back  ->  POST /api/groups/:groupId/settlements
// Body: { "toUserId": "...", "amount": 100 }
export const addSettlement = async (req: Request, res: Response) => {
  try {
    const userId = res.locals.userId; // me = the person paying
    const groupId = req.params.groupId;
    const { toUserId, amount } = req.body ?? {};

    if (typeof userId !== "string") {
      return res.status(401).json({ message: "Authentication required" });
    }

    if (typeof groupId !== "string" || !groupId.trim()) {
      return res.status(400).json({ message: "Group ID is required" });
    }

    if (typeof toUserId !== "string" || !toUserId.trim()) {
      return res.status(400).json({ message: "Please choose who you paid" });
    }

    if (typeof amount !== "number" && typeof amount !== "string") {
      return res.status(400).json({ message: "Amount is required" });
    }

    const settlement = await createSettlement(groupId, userId, toUserId, amount);

    return res.status(201).json({
      message: "Payment recorded successfully",
      settlement,
    });
  } catch (error) {
    if (error instanceof Error) {
      switch (error.message) {
        case "GROUP_ACCESS_DENIED":
          return res.status(403).json({ message: "You are not a member of this group" });

        case "CANNOT_PAY_YOURSELF":
          return res.status(400).json({ message: "You can't pay yourself" });

        case "RECEIVER_NOT_GROUP_MEMBER":
          return res.status(400).json({ message: "That person is not in this group" });

        case "INVALID_AMOUNT":
          return res.status(400).json({ message: "Amount must be a positive number with max 2 decimals" });
      }
    }

    console.error("Create settlement error:", error);
    return res.status(500).json({ message: "Failed to record payment" });
  }
};

// Payment history of a group  ->  GET /api/groups/:groupId/settlements
export const listGroupSettlements = async (req: Request, res: Response) => {
  try {
    const userId = res.locals.userId;
    const groupId = req.params.groupId;

    if (typeof userId !== "string") {
      return res.status(401).json({ message: "Authentication required" });
    }

    if (typeof groupId !== "string" || !groupId.trim()) {
      return res.status(400).json({ message: "Group ID is required" });
    }

    const settlements = await getGroupSettlements(groupId, userId);

    return res.status(200).json({
      message: "Settlements retrieved successfully",
      settlements,
    });
  } catch (error) {
    if (error instanceof Error && error.message === "GROUP_ACCESS_DENIED") {
      return res.status(403).json({ message: "You are not a member of this group" });
    }

    console.error("Get settlements error:", error);
    return res.status(500).json({ message: "Failed to fetch settlements" });
  }
};

// Undo a payment (only the person who paid)
//   ->  DELETE /api/groups/:groupId/settlements/:settlementId
export const removeSettlement = async (req: Request, res: Response) => {
  try {
    const userId = res.locals.userId;
    const { groupId, settlementId } = req.params;

    if (typeof userId !== "string") {
      return res.status(401).json({ message: "Authentication required" });
    }

    if (typeof groupId !== "string" || !groupId.trim()) {
      return res.status(400).json({ message: "Group ID is required" });
    }

    if (typeof settlementId !== "string" || !settlementId.trim()) {
      return res.status(400).json({ message: "Payment ID is required" });
    }

    await deleteSettlement(groupId, settlementId, userId);

    return res.status(200).json({ message: "Payment deleted successfully" });
  } catch (error) {
    if (error instanceof Error) {
      switch (error.message) {
        case "SETTLEMENT_NOT_FOUND":
          return res.status(404).json({ message: "Payment not found" });

        case "NOT_SETTLEMENT_PAYER":
          return res.status(403).json({ message: "Only the person who paid can delete this payment" });
      }
    }

    console.error("Delete settlement error:", error);
    return res.status(500).json({ message: "Failed to delete payment" });
  }
};

// One expense (for the Edit page)  ->  GET /api/expenses/:expenseId
export const getExpense = async (req: Request, res: Response) => {
  try {
    const userId = res.locals.userId;
    const expenseId = req.params.expenseId;

    if (typeof userId !== "string") {
      return res.status(401).json({ message: "Authentication required" });
    }

    if (typeof expenseId !== "string" || !expenseId.trim()) {
      return res.status(400).json({ message: "Expense ID is required" });
    }

    const expense = await getExpenseById(expenseId, userId);

    return res.status(200).json({
      message: "Expense retrieved successfully",
      expense,
    });
  } catch (error) {
    if (error instanceof Error) {
      switch (error.message) {
        case "EXPENSE_NOT_FOUND":
          return res.status(404).json({ message: "Expense not found" });

        case "GROUP_ACCESS_DENIED":
          return res.status(403).json({ message: "You are not a member of this group" });
      }
    }

    console.error("Get expense error:", error);
    return res.status(500).json({ message: "Failed to fetch expense" });
  }
};

// Edit an expense (only the payer)  ->  PUT /api/expenses/:expenseId
// Body: { "description": "Dinner", "amount": 120.5 }
export const editExpense = async (req: Request, res: Response) => {
  try {
    const userId = res.locals.userId;
    const expenseId = req.params.expenseId;
    // splits is optional: [{ userId, amount }] to change each person's share
    const { description, amount, splits, date, category } = req.body ?? {};

    if (typeof userId !== "string") {
      return res.status(401).json({ message: "Authentication required" });
    }

    if (typeof expenseId !== "string" || !expenseId.trim()) {
      return res.status(400).json({ message: "Expense ID is required" });
    }

    if (typeof description !== "string" || !description.trim()) {
      return res.status(400).json({ message: "Description is required" });
    }

    if (typeof amount !== "number" && typeof amount !== "string") {
      return res.status(400).json({ message: "Amount is required" });
    }

    if (splits !== undefined && !isValidSplitsShape(splits)) {
      return res.status(400).json({ message: "Splits must be a list of { userId, amount }" });
    }

    const expense = await updateExpense(expenseId, userId, description, amount, splits, {
      date,
      category,
    });

    return res.status(200).json({
      message: "Expense updated successfully",
      expense,
    });
  } catch (error) {
    if (error instanceof Error) {
      switch (error.message) {
        case "EXPENSE_NOT_FOUND":
          return res.status(404).json({ message: "Expense not found" });

        case "NOT_EXPENSE_PAYER":
          return res.status(403).json({ message: "Only the person who paid can edit this expense" });

        case "INVALID_DESCRIPTION":
          return res.status(400).json({ message: "Invalid expense description" });

        case "INVALID_AMOUNT":
          return res.status(400).json({ message: "Amount must be a positive number with max 2 decimals" });
      }

      const splitMessage = customSplitErrorMessage(error.message);
      if (splitMessage) {
        return res.status(400).json({ message: splitMessage });
      }
    }

    console.error("Update expense error:", error);
    return res.status(500).json({ message: "Failed to update expense" });
  }
};
