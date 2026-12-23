import { Router } from "express";
import { authenticate } from "../middleware/auth.middleware";
import {
  addMemberToGroup,
  createGroup,
  getGroups,
  getMembers,
  removeGroup,
  removeMember,
  updateGroup,
} from "../controllers/group.controller";

const router = Router();

router.post("/", authenticate, createGroup);
// Retrieve the authenticated user's groups.
router.get("/", authenticate, getGroups);
// Rename a group (creator only)
router.patch("/:groupId", authenticate, updateGroup);
// Delete a group (creator only, everyone must be settled)
router.delete("/:groupId", authenticate, removeGroup);
router.post("/:groupId/members", authenticate, addMemberToGroup);
//get member
router.get("/:groupId/members", authenticate, getMembers);
// Remove a member, or leave the group (when :userId is me)
router.delete("/:groupId/members/:userId", authenticate, removeMember);

export default router;
