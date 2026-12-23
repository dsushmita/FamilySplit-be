import { prisma } from "../lib/prisma";
import { getGroupBalances } from "./expense.service";

// Create a group and add the logged-in user as its first member.
export const createNewGroup = async (name: string, userId: string) => {
  return await prisma.group.create({
    data: {
      name,
      createdBy: {
        connect: { id: userId },
      },
      members: {
        create: {
          user: {
            connect: { id: userId },
          },
        },
      },
    },
    include: {
      members: {
        select: {
          userId: true,
          joinedAt: true,
        },
      },
    },
  });
};

// Retrieve all groups that the authenticated user belongs to.
export const getUserGroups = async (userId: string) => {
  return await prisma.group.findMany({
    where: {
      members: {
        some: {
          userId,
        },
      },
    },
    select: {
      id: true,
      name: true,
      createdAt: true,
      createdById: true,
      _count: {
        select: {
          members: true,
        },
      },
    },
    orderBy: {
      createdAt: "desc",
    },
  });
};

export const addGroupMember = async (
  groupId: string,
  email: string,
  currentUserId: string,
) => {
  //first we need to find the groups

  const group = await prisma.group.findUnique({ where: { id: groupId } });

  if (!group) {
    throw new Error("GROUP_NOT_FOUND");
  }

  //CHECK whether the logged in user create the group
  if (group.createdById !== currentUserId) {
    throw new Error("NOT_GROUP_CREATOR");
  }

  //Find the user we want to add .

  const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } })
  
  if (!user) {
    throw new Error ("USER_NOT_FOUND")
  }

  //Check if the user is already a member
  const existingMember = await prisma.groupMember.findUnique({ where: { userId_groupId: { userId: user.id, groupId } } })
  if (existingMember) {
    throw new Error ("Already_member")
  }

  //create the membership
  return await prisma.groupMember.create({ data: { userId: user.id, groupId, }, include: { user: { select: { id: true, name: true, email:true}}} })
};

export const getGroupMembers = async (
  groupId: string,
  userId: string
) => {
  // Check whether the logged-in user belongs to this group
  const membership = await prisma.groupMember.findUnique({
    where: {
      userId_groupId: {
        userId,
        groupId,
      },
    },
  });

  if (!membership) {
    throw new Error("GROUP_ACCESS_DENIED");
  }

  // Get all members of this group
  return await prisma.groupMember.findMany({
    where: {
      groupId,
    },
    select: {
      id: true,
      joinedAt: true,
      user: {
        select: {
          id: true,
          name: true,
          email: true,
        },
      },
    },
    orderBy: {
      joinedAt: "asc",
    },
  });
};

/**
 * Remove a member from a group, or leave a group yourself.
 * Used by: DELETE /api/groups/:groupId/members/:userId
 *
 * Rules:
 *   - You can always remove YOURSELF (= leave the group)
 *   - Only the group creator can remove OTHER people
 *   - The creator can't be removed / can't leave (they own the group)
 *   - The person's balance must be 0.00 (all debts settled first)
 */
export const removeGroupMember = async (
  groupId: string,
  memberUserId: string,   // the person being removed
  currentUserId: string   // the logged-in user
) => {
  // 1. Group must exist
  const group = await prisma.group.findUnique({ where: { id: groupId } });

  if (!group) {
    throw new Error("GROUP_NOT_FOUND");
  }

  // 2. Removing someone else? Only the creator can do that.
  const isLeaving = memberUserId === currentUserId;

  if (!isLeaving && group.createdById !== currentUserId) {
    throw new Error("NOT_GROUP_CREATOR");
  }

  // 3. The creator stays in the group
  if (memberUserId === group.createdById) {
    throw new Error("CANNOT_REMOVE_CREATOR");
  }

  // 4. Load everyone's balance (also checks that I am a member -> GROUP_ACCESS_DENIED)
  const balances = await getGroupBalances(groupId, currentUserId);
  const member = balances.find((item) => item.user.id === memberUserId);

  if (!member) {
    throw new Error("MEMBER_NOT_FOUND");
  }

  // 5. Balance must be exactly 0 ("0.00"), otherwise money would be lost
  if (Number(member.balance) !== 0) {
    throw new Error("BALANCE_NOT_SETTLED");
  }

  // 6. Delete the membership (the user and their old expenses stay)
  await prisma.groupMember.delete({
    where: { userId_groupId: { userId: memberUserId, groupId } },
  });
};

// Find a group and check that the logged-in user created it.
// Used by renameGroup and deleteGroup.
const ensureGroupCreator = async (groupId: string, userId: string) => {
  const group = await prisma.group.findUnique({ where: { id: groupId } });

  if (!group) {
    throw new Error("GROUP_NOT_FOUND");
  }

  if (group.createdById !== userId) {
    throw new Error("NOT_GROUP_CREATOR");
  }

  return group;
};

// Rename a group. Only the creator can do it.
// Used by: PATCH /api/groups/:groupId
export const renameGroup = async (groupId: string, name: string, userId: string) => {
  await ensureGroupCreator(groupId, userId);

  return await prisma.group.update({
    where: { id: groupId },
    data: { name },
    select: { id: true, name: true, createdAt: true, createdById: true },
  });
};

/**
 * Delete a whole group. Only the creator can do it,
 * and only when EVERY member's balance is 0.00 (otherwise debts would disappear).
 * Used by: DELETE /api/groups/:groupId
 *
 * The schema has onDelete: Cascade, so deleting the group also deletes its
 * members, expenses (and their splits) and settlements automatically.
 */
export const deleteGroup = async (groupId: string, userId: string) => {
  await ensureGroupCreator(groupId, userId);

  // Everyone's balance in this group (also checks I'm a member)
  const balances = await getGroupBalances(groupId, userId);
  const someoneNotSettled = balances.some((member) => Number(member.balance) !== 0);

  if (someoneNotSettled) {
    throw new Error("GROUP_NOT_SETTLED");
  }

  await prisma.group.delete({ where: { id: groupId } });
};
