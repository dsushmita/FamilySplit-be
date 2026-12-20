/**
 * EXPENSE SERVICE
 * ---------------
 * The service layer talks to the database (through Prisma).
 * The controller validates the request, then calls these functions.
 *
 * Flow:  route -> authenticate middleware -> controller -> service (this file) -> database
 *
 * MONEY RULE:
 * We never do math with decimal numbers like 10.10 + 20.20 in JavaScript,
 * because floating point gives wrong answers (0.1 + 0.2 = 0.30000000000000004).
 * Instead we convert money to CENTS (whole numbers), do the math, and convert back.
 *   "100.50"  -> 10050 cents
 *   10050     -> "100.50"
 */

import { Prisma } from "../generated/prisma/client";
import { prisma } from "../lib/prisma";

// Largest value that fits in the database column Decimal(12, 2) -> 9,999,999,999.99
const MAX_AMOUNT_CENTS = 999_999_999_999;

// ---------------------------------------------------------------------------
// Helper functions (used only inside this file)
// ---------------------------------------------------------------------------

// Convert user input like "100.50" or 100.5 into cents (10050).
// Throws INVALID_AMOUNT if the value is not a positive amount with max 2 decimals,
// or if it is too big for the database column.
const toCents = (amount: string | number): number => {
  const value = String(amount).trim();

  // Allow only digits with an optional 1-2 digit decimal part. e.g. "10", "10.5", "10.50"
  if (!/^\d+(\.\d{1,2})?$/.test(value)) {
    throw new Error("INVALID_AMOUNT");
  }

  const [whole, fraction = ""] = value.split(".");
  // padEnd makes "5" -> "50" so "10.5" becomes 1050 cents, not 1005
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));

  if (cents <= 0 || cents > MAX_AMOUNT_CENTS) {
    throw new Error("INVALID_AMOUNT");
  }

  return cents;
};

// Convert cents (10050) back into a decimal string ("100.50") for the database / response.
const fromCents = (cents: number): string => {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
};

// Convert a Prisma Decimal value (from the database) into cents.
// Prisma returns Decimal objects, so we read them as strings first.
const decimalToCents = (value: { toString(): string }): number => {
  const [whole, fraction = ""] = value.toString().split(".");
  const negative = whole.startsWith("-");
  const cents = Math.abs(Number(whole)) * 100 + Number(fraction.padEnd(2, "0").slice(0, 2));
  return negative ? -cents : cents;
};

// Make sure the logged-in user belongs to the group.
// Every expense function uses this, so a stranger can't read or add expenses.
const ensureGroupMember = async (groupId: string, userId: string) => {
  const membership = await prisma.groupMember.findUnique({
    where: { userId_groupId: { userId, groupId } }, // uses @@unique([userId, groupId]) from the schema
  });

  if (!membership) {
    throw new Error("GROUP_ACCESS_DENIED");
  }
};

// Split the total equally between people, in cents.
// If it doesn't divide evenly, the leftover cents go to the first people.
// Example: 1000 cents between 3 people -> [334, 333, 333]  (total is still 1000)
const splitEqually = (totalCents: number, userIds: string[]) => {
  const share = Math.floor(totalCents / userIds.length);
  const remainder = totalCents % userIds.length;

  return userIds.map((userId, index) => ({
    userId,
    cents: share + (index < remainder ? 1 : 0),
  }));
};

// What we send back to the frontend for each expense (no passwordHash etc).
const expenseSelect = {
  id: true,
  description: true,
  amount: true,
  createdAt: true,
  spentAt: true,
  category: true,
  groupId: true,
  paidBy: { select: { id: true, name: true, email: true } },
  splits: {
    select: {
      id: true,
      amount: true,
      user: { select: { id: true, name: true, email: true } },
    },
  },
} as const;

// ---------------------------------------------------------------------------
// Expense date & category
// ---------------------------------------------------------------------------

// The categories the app understands (the frontend shows an icon for each)
export const EXPENSE_CATEGORIES = [
  "food",
  "groceries",
  "rent",
  "utilities",
  "transport",
  "travel",
  "entertainment",
  "shopping",
  "health",
  "other",
] as const;

// Optional extra details for an expense, as sent by the frontend
export type ExpenseExtras = { date?: unknown; category?: unknown };

// Check the optional date and category, and turn them into database values.
// Anything left out stays undefined, so Prisma keeps the default / old value.
//   date:     "2026-12-18" (YYYY-MM-DD), not more than 1 day in the future
//   category: one of EXPENSE_CATEGORIES
const parseExpenseExtras = ({ date, category }: ExpenseExtras) => {
  let spentAt: Date | undefined;

  if (date !== undefined) {
    // Exactly YYYY-MM-DD, e.g. "2026-12-18"
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new Error("INVALID_DATE");
    }

    // Noon UTC, so the day doesn't shift in any time zone (Sydney, Kathmandu...)
    spentAt = new Date(`${date}T12:00:00.000Z`);

    // "2026-02-31" is not a real day -> JavaScript moves it to March, so compare back
    if (Number.isNaN(spentAt.getTime()) || spentAt.toISOString().slice(0, 10) !== date) {
      throw new Error("INVALID_DATE");
    }

    // No expenses far in the future (1 day of slack for time zones)
    const tomorrow = Date.now() + 24 * 60 * 60 * 1000;
    if (spentAt.getTime() > tomorrow) {
      throw new Error("INVALID_DATE");
    }
  }

  let validCategory: string | undefined;

  if (category !== undefined) {
    if (
      typeof category !== "string" ||
      !(EXPENSE_CATEGORIES as readonly string[]).includes(category)
    ) {
      throw new Error("INVALID_CATEGORY");
    }
    validCategory = category;
  }

  return { spentAt, category: validCategory };
};

// ---------------------------------------------------------------------------
// Service functions (exported, used by the controller)
// ---------------------------------------------------------------------------

// One person's exact share, sent by the frontend for a custom split
export type CustomSplit = { userId: string; amount: string | number };

// Check a custom split and convert it to cents.
// Rules: every person is in the group, nobody twice, every amount valid,
// and the shares add up EXACTLY to the total.
const buildCustomSplits = (
  customSplits: CustomSplit[],
  memberIds: string[],
  totalCents: number
) => {
  if (customSplits.length === 0) {
    throw new Error("INVALID_SPLITS");
  }

  const seen = new Set<string>();
  let sumCents = 0;

  const result = customSplits.map((split) => {
    if (!memberIds.includes(split.userId)) {
      throw new Error("SPLIT_USER_NOT_MEMBER");
    }

    if (seen.has(split.userId)) {
      throw new Error("INVALID_SPLITS"); // same person twice
    }
    seen.add(split.userId);

    const cents = toCents(split.amount); // throws INVALID_AMOUNT
    sumCents += cents;

    return { userId: split.userId, cents };
  });

  // e.g. total 100.00 but shares 60 + 30 = 90 -> error
  if (sumCents !== totalCents) {
    throw new Error("SPLITS_TOTAL_MISMATCH");
  }

  return result;
};

// Create an expense.
//   no customSplits -> split equally between ALL group members (as before)
//   customSplits    -> use the exact amount for each person
// Used by: POST /api/groups/:groupId/expenses
export const createExpense = async (
  groupId: string,
  paidById: string,
  description: string,
  amount: number,
  currentUserId: string,
  customSplits?: CustomSplit[],
  extras: ExpenseExtras = {} // optional { date, category }
) => {
  // 0. Check date & category first (throws INVALID_DATE / INVALID_CATEGORY)
  const { spentAt, category } = parseExpenseExtras(extras);

  // 1. Check whether the group exists (and load its members)
  const group = await prisma.group.findUnique({
    where: { id: groupId },
    include: { members: true },
  });

  if (!group) {
    throw new Error("GROUP_NOT_FOUND");
  }

  // 2. Check whether the logged-in user belongs to the group
  const isMember = group.members.some((member) => member.userId === currentUserId);

  if (!isMember) {
    throw new Error("NOT_GROUP_MEMBER");
  }

  // 3. Check whether the payer belongs to the group
  const isPayerMember = group.members.some((member) => member.userId === paidById);

  if (!isPayerMember) {
    throw new Error("PAYER_NOT_GROUP_MEMBER");
  }

  // 4. Validate description
  if (typeof description !== "string" || !description.trim()) {
    throw new Error("INVALID_DESCRIPTION");
  }

  // 5. Validate amount and convert it to cents (throws INVALID_AMOUNT if bad or too big)
  const totalCents = toCents(amount);

  if (group.members.length === 0) {
    throw new Error("NO_GROUP_MEMBERS");
  }

  // 6. Work out each person's share in cents.
  const memberIds = group.members.map((member) => member.userId);

  const shares = customSplits
    ? buildCustomSplits(customSplits, memberIds, totalCents)
    // Equal split. Sort by user ID so the leftover cents always go to the same people.
    : splitEqually(totalCents, [...memberIds].sort());

  const splits = shares.map(({ userId, cents }) => ({
    userId,
    amount: new Prisma.Decimal(fromCents(cents)),
  }));

  // 7. Save expense and splits in one database operation
  return await prisma.expense.create({
    data: {
      spentAt,  // undefined -> database default (now)
      category, // undefined -> database default ("other")
      description: description.trim(),
      amount: new Prisma.Decimal(fromCents(totalCents)),
      groupId,
      paidById,
      splits: { create: splits },
    },
    select: expenseSelect,
  });
};

// ---------------------------------------------------------------------------
// Not connected to a route yet — ready for the next features
// (expense list, expense details, delete expense, group balances).
// ---------------------------------------------------------------------------

// Get all expenses of a group, newest first.
export const getGroupExpenses = async (groupId: string, userId: string) => {
  await ensureGroupMember(groupId, userId);

  return await prisma.expense.findMany({
    where: { groupId },
    select: expenseSelect,
    // By the date it happened; same day -> the one saved last comes first
    orderBy: [{ spentAt: "desc" }, { createdAt: "desc" }],
  });
};

// Get one expense by its ID (only if the user is in that expense's group).
export const getExpenseById = async (expenseId: string, userId: string) => {
  const expense = await prisma.expense.findUnique({
    where: { id: expenseId },
    select: expenseSelect,
  });

  if (!expense) {
    throw new Error("EXPENSE_NOT_FOUND");
  }

  await ensureGroupMember(expense.groupId, userId);

  return expense;
};

// Edit an expense's description and amount. Only the person who paid it can edit it.
// Used by: PUT /api/expenses/:expenseId
//
// The split is recalculated between the SAME people as before
// (people who joined the group later are not added to an old expense).
export const updateExpense = async (
  expenseId: string,
  userId: string,
  description: string,
  amount: string | number,
  customSplits?: CustomSplit[], // optional: new exact amount per person
  extras: ExpenseExtras = {}    // optional { date, category }
) => {
  // 0. Check date & category (undefined = keep the old value)
  const { spentAt, category } = parseExpenseExtras(extras);

  // 1. Load the expense with the people in its split
  const expense = await prisma.expense.findUnique({
    where: { id: expenseId },
    select: {
      id: true,
      paidById: true,
      amount: true,
      groupId: true,
      splits: { select: { userId: true } },
    },
  });

  if (!expense) {
    throw new Error("EXPENSE_NOT_FOUND");
  }

  // 2. Only the payer can edit
  if (expense.paidById !== userId) {
    throw new Error("NOT_EXPENSE_PAYER");
  }

  // 3. Validate description and amount (toCents throws INVALID_AMOUNT)
  if (typeof description !== "string" || !description.trim()) {
    throw new Error("INVALID_DESCRIPTION");
  }

  const totalCents = toCents(amount);

  // 4. Custom split sent -> save exactly those amounts
  if (customSplits) {
    // Allowed people: current group members + people already in this expense
    // (so someone who left the group can still keep their old share)
    const members = await prisma.groupMember.findMany({
      where: { groupId: expense.groupId },
      select: { userId: true },
    });
    const allowedIds = [
      ...new Set([
        ...members.map((member) => member.userId),
        ...expense.splits.map((split) => split.userId),
      ]),
    ];

    // Same checks as createExpense (throws INVALID_SPLITS / SPLIT_USER_NOT_MEMBER / SPLITS_TOTAL_MISMATCH)
    const shares = buildCustomSplits(customSplits, allowedIds, totalCents);

    return await prisma.expense.update({
      where: { id: expenseId },
      data: {
        description: description.trim(),
        amount: new Prisma.Decimal(fromCents(totalCents)),
        spentAt,
        category,
        splits: {
          deleteMany: {}, // remove all old splits
          create: shares.map(({ userId, cents }) => ({
            userId,
            amount: new Prisma.Decimal(fromCents(cents)),
          })),
        },
      },
      select: expenseSelect,
    });
  }

  // 4a. Amount didn't change? Only update the description and KEEP the old shares.
  //     (so a custom split is not reset to an equal split)
  if (totalCents === decimalToCents(expense.amount)) {
    return await prisma.expense.update({
      where: { id: expenseId },
      data: { description: description.trim(), spentAt, category },
      select: expenseSelect,
    });
  }

  // 4b. Amount changed -> new equal shares for the same people (sorted, like createExpense)
  const userIds = expense.splits.map((split) => split.userId).sort();
  const splits = splitEqually(totalCents, userIds).map(({ userId, cents }) => ({
    userId,
    amount: new Prisma.Decimal(fromCents(cents)),
  }));

  // 5. Save in ONE database operation:
  //    update the expense, delete the old splits, create the new ones
  return await prisma.expense.update({
    where: { id: expenseId },
    data: {
      description: description.trim(),
      amount: new Prisma.Decimal(fromCents(totalCents)),
      spentAt,
      category,
      splits: {
        deleteMany: {},    // remove all old splits of this expense
        create: splits,    // add the recalculated splits
      },
    },
    select: expenseSelect,
  });
};

// Delete an expense. Only the person who paid it can delete it.
// Its splits are deleted automatically because of onDelete: Cascade in the schema.
export const deleteExpense = async (expenseId: string, userId: string) => {
  const expense = await prisma.expense.findUnique({
    where: { id: expenseId },
    select: { id: true, paidById: true },
  });

  if (!expense) {
    throw new Error("EXPENSE_NOT_FOUND");
  }

  if (expense.paidById !== userId) {
    throw new Error("NOT_EXPENSE_PAYER");
  }

  await prisma.expense.delete({ where: { id: expenseId } });
};

/**
 * Work out how much each member is owed or owes in a group.
 *
 *   balance = (total this person PAID) - (total of this person's SHARES)
 *
 *   positive balance -> others owe this person money
 *   negative balance -> this person owes money
 *   zero             -> settled
 *
 * Example: Ram pays 300 for dinner split between Ram, Sita, Hari (100 each)
 *   Ram:  paid 300 - share 100 = +200  (gets 200 back)
 *   Sita: paid 0   - share 100 = -100  (owes 100)
 *   Hari: paid 0   - share 100 = -100  (owes 100)
 */
export const getGroupBalances = async (groupId: string, userId: string) => {
  await ensureGroupMember(groupId, userId);

  // Load members, all expenses (with splits) and all settle-up payments of the group.
  const [members, expenses, settlements] = await Promise.all([
    prisma.groupMember.findMany({
      where: { groupId },
      select: { user: { select: { id: true, name: true, email: true } } },
    }),
    prisma.expense.findMany({
      where: { groupId },
      select: {
        amount: true,
        paidById: true,
        splits: { select: { userId: true, amount: true } },
      },
    }),
    prisma.settlement.findMany({
      where: { groupId },
      select: { fromUserId: true, toUserId: true, amount: true },
    }),
  ]);

  // Map of userId -> totals in cents. Start everyone at 0.
  //   paid / owed         -> from expenses
  //   sent / received     -> from settle-up payments
  type Totals = { paid: number; owed: number; sent: number; received: number };
  const empty = (): Totals => ({ paid: 0, owed: 0, sent: 0, received: 0 });

  const totals = new Map<string, Totals>();
  for (const member of members) {
    totals.set(member.user.id, empty());
  }

  // Add up what each person paid and what each person's share was.
  // (?? handles a user who has expenses but already left the group.)
  for (const expense of expenses) {
    const payer = totals.get(expense.paidById) ?? empty();
    payer.paid += decimalToCents(expense.amount);
    totals.set(expense.paidById, payer);

    for (const split of expense.splits) {
      const person = totals.get(split.userId) ?? empty();
      person.owed += decimalToCents(split.amount);
      totals.set(split.userId, person);
    }
  }

  // Settle-up payments: Sita pays Ram 100
  //   Sita (from) sent 100     -> her balance goes UP   (she owes less)
  //   Ram  (to)   received 100 -> his balance goes DOWN (he is owed less)
  for (const settlement of settlements) {
    const cents = decimalToCents(settlement.amount);

    const from = totals.get(settlement.fromUserId) ?? empty();
    from.sent += cents;
    totals.set(settlement.fromUserId, from);

    const to = totals.get(settlement.toUserId) ?? empty();
    to.received += cents;
    totals.set(settlement.toUserId, to);
  }

  // Build the response. Amounts go back as strings like "200.00".
  //   balance = paid - shares + sent - received
  return members.map(({ user }) => {
    const { paid, owed, sent, received } = totals.get(user.id) ?? empty();
    return {
      user,
      totalPaid: fromCents(paid),
      totalShare: fromCents(owed),
      balance: fromCents(paid - owed + sent - received),
    };
  });
};


// Get expenses from ALL groups the user belongs to, newest first.
// limit = how many to return (leave it out to get all of them).
// Used by: GET /api/expenses/recent (latest 5, Dashboard) and GET /api/expenses (all)
export const getRecentExpenses = async (userId: string, limit?: number) => {
  return await prisma.expense.findMany({
    // only expenses in groups where this user is a member
    where: { group: { members: { some: { userId } } } },
    select: {
      ...expenseSelect,                          // same fields as other expense APIs
      group: { select: { id: true, name: true } }, // + group name for the card
    },
    orderBy: [{ spentAt: "desc" }, { createdAt: "desc" }], // newest first (by date it happened)
    take: limit,                    // undefined = no limit
  });
};
// My balance in every group I belong to, plus overall totals.
// Used by: GET /api/expenses/balances (Dashboard cards)
export const getMyBalances = async (userId: string) => {
  // Load 5 lists at the same time
  const [memberships, paidExpenses, myShares, sentPayments, receivedPayments] = await Promise.all([
    // groups I belong to
    prisma.groupMember.findMany({ where: { userId }, select: { groupId: true } }),
    // expenses I paid
    prisma.expense.findMany({ where: { paidById: userId }, select: { groupId: true, amount: true } }),
    // my share of every expense (with its group)
    prisma.expenseSplit.findMany({
      where: { userId },
      select: { amount: true, expense: { select: { groupId: true } } },
    }),
    // settle-up payments I sent
    prisma.settlement.findMany({ where: { fromUserId: userId }, select: { groupId: true, amount: true } }),
    // settle-up payments I received
    prisma.settlement.findMany({ where: { toUserId: userId }, select: { groupId: true, amount: true } }),
  ]);

  // groupId -> my balance in cents. Start every group at 0.
  const balances = new Map<string, number>();
  for (const { groupId } of memberships) {
    balances.set(groupId, 0);
  }

  // + what I paid
  for (const expense of paidExpenses) {
    if (balances.has(expense.groupId)) {
      balances.set(expense.groupId, (balances.get(expense.groupId) ?? 0) + decimalToCents(expense.amount));
    }
  }

  // − my shares
  for (const share of myShares) {
    const groupId = share.expense.groupId;
    if (balances.has(groupId)) {
      balances.set(groupId, (balances.get(groupId) ?? 0) - decimalToCents(share.amount));
    }
  }

  // + settle-up payments I sent (I owe less now)
  for (const payment of sentPayments) {
    if (balances.has(payment.groupId)) {
      balances.set(payment.groupId, (balances.get(payment.groupId) ?? 0) + decimalToCents(payment.amount));
    }
  }

  // − settle-up payments I received (I am owed less now)
  for (const payment of receivedPayments) {
    if (balances.has(payment.groupId)) {
      balances.set(payment.groupId, (balances.get(payment.groupId) ?? 0) - decimalToCents(payment.amount));
    }
  }

  // Add up the totals for the Dashboard cards
  let toPayCents = 0;
  let toReceiveCents = 0;

  const groups = [...balances].map(([groupId, cents]) => {
    if (cents > 0) toReceiveCents += cents;
    if (cents < 0) toPayCents += -cents;
    return { groupId, balance: fromCents(cents) };
  });

  return {
    groups, // [{ groupId, balance: "106.00" }]
    toPay: fromCents(toPayCents),
    toReceive: fromCents(toReceiveCents),
    netBalance: fromCents(toReceiveCents - toPayCents),
  };
};

// ---------------------------------------------------------------------------
// SETTLE UP
// ---------------------------------------------------------------------------

// What we send back for each settle-up payment
const settlementSelect = {
  id: true,
  amount: true,
  createdAt: true,
  groupId: true,
  fromUser: { select: { id: true, name: true, email: true } },
  toUser: { select: { id: true, name: true, email: true } },
} as const;

// Record that the logged-in user (fromUserId) paid money back to another member.
// Used by: POST /api/groups/:groupId/settlements
export const createSettlement = async (
  groupId: string,
  fromUserId: string,
  toUserId: string,
  amount: string | number
) => {
  // 1. I must be in the group (throws GROUP_ACCESS_DENIED)
  await ensureGroupMember(groupId, fromUserId);

  // 2. Can't pay yourself
  if (toUserId === fromUserId) {
    throw new Error("CANNOT_PAY_YOURSELF");
  }

  // 3. The person I pay must be in the same group
  const receiver = await prisma.groupMember.findUnique({
    where: { userId_groupId: { userId: toUserId, groupId } },
  });

  if (!receiver) {
    throw new Error("RECEIVER_NOT_GROUP_MEMBER");
  }

  // 4. Validate amount (throws INVALID_AMOUNT)
  const cents = toCents(amount);

  // 5. Save it
  return await prisma.settlement.create({
    data: {
      groupId,
      fromUserId,
      toUserId,
      amount: new Prisma.Decimal(fromCents(cents)),
    },
    select: settlementSelect,
  });
};

// All settle-up payments of a group, newest first.
// Used by: GET /api/groups/:groupId/settlements
export const getGroupSettlements = async (groupId: string, userId: string) => {
  await ensureGroupMember(groupId, userId);

  return await prisma.settlement.findMany({
    where: { groupId },
    select: settlementSelect,
    orderBy: { createdAt: "desc" },
  });
};

// Undo a payment recorded by mistake. Only the person who PAID can delete it.
// Used by: DELETE /api/groups/:groupId/settlements/:settlementId
// Balances update automatically, because they are calculated from the remaining payments.
export const deleteSettlement = async (
  groupId: string,
  settlementId: string,
  userId: string
) => {
  const settlement = await prisma.settlement.findUnique({
    where: { id: settlementId },
    select: { id: true, groupId: true, fromUserId: true },
  });

  // Not found, or it belongs to a different group than the URL says
  if (!settlement || settlement.groupId !== groupId) {
    throw new Error("SETTLEMENT_NOT_FOUND");
  }

  if (settlement.fromUserId !== userId) {
    throw new Error("NOT_SETTLEMENT_PAYER");
  }

  await prisma.settlement.delete({ where: { id: settlementId } });
};
