import bcrypt from "bcrypt";
import { prisma } from "../lib/prisma"

export const getAllUsers = async () => {
    return await prisma.user.findMany()
}

export const createNewUser = async (name:string, email:string) => {
    return await prisma.user.create({
        data: {
            name,
            email
        }
    })
}

// ---------- Profile (the logged-in user) ----------

// Fields we are happy to send to the frontend (never the passwordHash!)
const profileSelect = {
    id: true,
    name: true,
    email: true,
    createdAt: true,
} as const;

// Get my own profile. Returns null if the user no longer exists.
export const getProfile = async (userId: string) => {
    return await prisma.user.findUnique({
        where: { id: userId },
        select: profileSelect,
    });
}

// Change my name
export const updateProfileName = async (userId: string, name: string) => {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });

    if (!user) {
        throw new Error("USER_NOT_FOUND");
    }

    return await prisma.user.update({
        where: { id: userId },
        data: { name },
        select: profileSelect,
    });
}

// Change my password. The current password must be correct first.
export const changePassword = async (userId: string, currentPassword: string, newPassword: string) => {
    const user = await prisma.user.findUnique({ where: { id: userId } });

    if (!user) {
        throw new Error("USER_NOT_FOUND");
    }

    // Accounts made without a password cannot use this
    if (!user.passwordHash) {
        throw new Error("NO_PASSWORD_SET");
    }

    // Check the current password, the same way login does
    const isCurrentValid = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!isCurrentValid) {
        throw new Error("WRONG_PASSWORD");
    }

    // Hash the new password (same cost as register) and save it
    const passwordHash = await bcrypt.hash(newPassword, 12);

    await prisma.user.update({
        where: { id: userId },
        data: { passwordHash },
    });
}
