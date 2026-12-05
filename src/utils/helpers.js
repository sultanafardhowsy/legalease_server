const { ObjectId } = require("mongodb");

// Returns an ObjectId, or null when the value is not a valid 24-char hex id.
// Use it instead of `new ObjectId(x)` on user input so bad ids give 400, not 500.
const toObjectId = (value) => {
  if (value instanceof ObjectId) return value;
  if (typeof value === "string" && /^[a-f\d]{24}$/i.test(value)) return new ObjectId(value);
  return null;
};

// Escapes user input before it is placed inside a MongoDB $regex.
const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

module.exports = { toObjectId, escapeRegex };
