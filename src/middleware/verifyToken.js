const { sessionCollection, userCollection } = require("../config/db");

// Verifies the Better Auth session token (header or cookie) against MongoDB
const verifyToken = async (req, res, next) => {
  try {
    // Check Authorization header first
    const [scheme, headerToken] = (req.headers.authorization || "").split(" ");
    let token = scheme === "Bearer" && headerToken && headerToken !== "undefined" ? headerToken : null;

    // Fallback: read from Better Auth session cookie
    if (!token && req.headers.cookie) {
      const cookies = req.headers.cookie.split(";").reduce((acc, c) => {
        const i = c.indexOf("=");
        if (i > -1) acc[c.slice(0, i).trim()] = c.slice(i + 1).trim();
        return acc;
      }, {});

      const rawToken =
        cookies["better-auth.session_token"] || cookies["__Secure-better-auth.session_token"];

      // Strip the .signature part Better Auth appends
      if (rawToken) {
        token = decodeURIComponent(rawToken).split(".")[0];
      }
    }

    if (!token) {
      return res.status(401).json({ message: "Unauthorized: No token provided" });
    }

    const sessionRecord = await sessionCollection.findOne({ token });

    if (!sessionRecord || new Date(sessionRecord.expiresAt) < new Date()) {
      return res.status(401).json({ message: "Unauthorized: Invalid or expired session" });
    }

    const user = await userCollection.findOne({ _id: sessionRecord.userId });
    if (!user) {
      return res.status(401).json({ message: "Unauthorized: User not found" });
    }

    req.user = user;
    next();
  } catch (err) {
    console.error("verifyToken error:", err);
    res.status(401).json({ message: "Unauthorized" });
  }
};

module.exports = verifyToken;
