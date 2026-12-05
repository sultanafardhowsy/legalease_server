const { toObjectId } = require("../utils/helpers");
const { userCollection, sessionCollection } = require("../config/db");

const ROLES = ["client", "lawyer", "admin"];

// GET /api/users  (admin)
const getUsers = async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit) || 8, 1), 100);
    const skip = (page - 1) * limit;

    const [totalUsers, users] = await Promise.all([
      userCollection.countDocuments(),
      userCollection.find({}).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
    ]);

    res.json({
      users,
      totalPages: Math.ceil(totalUsers / limit),
      totalUsers,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, message: "Failed to fetch users" });
  }
};

// PATCH /api/users/:id/role  (admin)
const updateUserRole = async (req, res) => {
  try {
    const userOid = toObjectId(req.params.id);
    if (!userOid) return res.status(400).json({ success: false, message: "Invalid user id" });

    const { role } = req.body;
    if (!ROLES.includes(role)) {
      return res
        .status(400)
        .json({ success: false, message: `Role must be one of: ${ROLES.join(", ")}` });
    }
    if (userOid.equals(req.user._id) && role !== "admin") {
      return res.status(400).json({ success: false, message: "You cannot remove your own admin role" });
    }

    const result = await userCollection.updateOne(
      { _id: userOid },
      { $set: { role, updatedAt: new Date() } },
    );

    if (result.matchedCount === 0) {
      return res.status(404).json({ success: false, message: "User not found" });
    }
    res.json({ success: true, message: "User role updated successfully" });
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, message: "Failed to update role" });
  }
};

// DELETE /api/users/:id  (admin)
const deleteUser = async (req, res) => {
  try {
    const userOid = toObjectId(req.params.id);
    if (!userOid) return res.status(400).json({ success: false, message: "Invalid user id" });
    if (userOid.equals(req.user._id)) {
      return res.status(400).json({ success: false, message: "You cannot delete your own account" });
    }

    const result = await userCollection.deleteOne({ _id: userOid });

    if (result.deletedCount === 0) {
      return res.status(404).json({ success: false, message: "User not found" });
    }
    // Log the deleted user out everywhere
    await sessionCollection.deleteMany({ userId: userOid });

    res.json({ success: true, message: "User deleted successfully" });
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, message: "Failed to delete user" });
  }
};

module.exports = { getUsers, updateUserRole, deleteUser };
