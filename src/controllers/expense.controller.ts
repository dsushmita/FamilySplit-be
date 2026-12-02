
import type { Request, Response } from "express";
import {
  createExpense,
  deleteExpense,
  getGroupBalances,
  getGroupExpenses,
  getMyBalances,
  getRecentExpenses,
} from "../services/expense.service";

export const addExpense = async (req: Request, res: Response) => {
  try {
    // Get logged-in user ID from JWT middleware
    const currentUserId = res.locals.userId;

    // Get group ID from URL
    const groupId = req.params.groupId;

    // Get expense details from request body
    const { description, amount, paidById } = req.body ?? {};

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

    // Call expense service
    const expense = await createExpense(
      groupId,
      paidById,
      description,
      amount,
      currentUserId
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
