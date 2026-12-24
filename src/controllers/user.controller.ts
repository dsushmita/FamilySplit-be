import { Request, Response } from "express";
import { prisma } from "../lib/prisma";
import { Prisma } from "../generated/prisma/client";
import {
  changePassword,
  createNewUser,
  getAllUsers,
  getProfile,
  updateProfileName,
} from "../services/user.service";

// ---------- Profile (the logged-in user) ----------

// GET /api/profile -> my id, name, email and join date
export const getMyProfile = async (req: Request, res: Response) => {
  try {
    const userId = res.locals.userId as string;
    const user = await getProfile(userId);

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    // "userId" is kept because the frontend's fetchCurrentUserId already reads it
    return res.status(200).json({ message: "You are authenticated", userId, user });
  } catch (error) {
    console.error("Get profile error:", error);
    return res.status(500).json({ message: "Failed to load profile" });
  }
};

// PATCH /api/profile  { name }
export const updateMyProfile = async (req: Request, res: Response) => {
  try {
    const { name } = req.body ?? {};

    if (typeof name !== "string" || !name.trim()) {
      return res.status(400).json({ message: "Name is required" });
    }

    if (name.trim().length > 100) {
      return res.status(400).json({ message: "Name must be 100 characters or less" });
    }

    const user = await updateProfileName(res.locals.userId as string, name.trim());

    return res.status(200).json({ message: "Profile updated", user });
  } catch (error) {
    if (error instanceof Error && error.message === "USER_NOT_FOUND") {
      return res.status(404).json({ message: "User not found" });
    }
    console.error("Update profile error:", error);
    return res.status(500).json({ message: "Failed to update profile" });
  }
};

// PUT /api/profile/password  { currentPassword, newPassword }
export const changeMyPassword = async (req: Request, res: Response) => {
  try {
    const { currentPassword, newPassword } = req.body ?? {};

    if (
      typeof currentPassword !== "string" ||
      typeof newPassword !== "string" ||
      !currentPassword ||
      !newPassword
    ) {
      return res.status(400).json({ message: "Current and new password are required" });
    }

    // Same rule as register
    if (newPassword.length < 12 || newPassword.length > 72) {
      return res.status(400).json({ message: "Password must be between 12 and 72 characters" });
    }

    if (newPassword === currentPassword) {
      return res.status(400).json({ message: "New password must be different from the current one" });
    }

    await changePassword(res.locals.userId as string, currentPassword, newPassword);

    return res.status(200).json({ message: "Password changed" });
  } catch (error) {
    if (error instanceof Error) {
      if (error.message === "USER_NOT_FOUND") {
        return res.status(404).json({ message: "User not found" });
      }
      if (error.message === "WRONG_PASSWORD") {
        // 400, not 401: a 401 would make the frontend log the user out
        return res.status(400).json({ message: "Current password is incorrect" });
      }
      if (error.message === "NO_PASSWORD_SET") {
        return res.status(400).json({ message: "This account has no password set" });
      }
    }
    console.error("Change password error:", error);
    return res.status(500).json({ message: "Failed to change password" });
  }
};

//get all the list of data of the table
export const getUsers = async (req: Request, res: Response) => {
  try {
    const users = getAllUsers();
    return res.status(200).json(users);
  } catch (error) {
    console.log(error);
    return res.status(500).json({
      message: "Failed to fetch users",
    });
  }
};

//step to create the User
export const createUser = async (req: Request, res: Response) => {
  try {
    const { name, email } = req.body;

    if (
      typeof name !== "string" ||
      typeof email !== "string" ||
      !name.trim() ||
      !email.trim()
    ) {
      return res.status(400).json({
        message: "Name and email are required",
      });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!emailRegex.test(email.trim())) {
      return res.status(400).json({
        message: "Invalid email format",
      });
    }
    const user = await createNewUser(name.trim(), email.trim().toLowerCase());

    return res.status(201).json(user);
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return res.status(409).json({
        message: "Email already exists",
      });
    }
    console.log("error");
    return res.status(500).json({
      message: "Failed to create user",
    });
  }
};
