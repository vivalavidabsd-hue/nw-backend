const express = require("express");
const router = express.Router();

const { auth } = require("../middleware/auth");
const { businessDashboard } = require("../controllers/admin");

// Admin or Instructor (privileged pages will later be gated by top/mid-level access-email + OTP)
router.get("/business-dashboard", auth, (req, res, next) => {
  const { accountType } = req.user;
  if (accountType !== "Admin" && accountType !== "Instructor") {
    return res.status(403).json({ success: false, message: "Forbidden" });
  }
  next();
}, businessDashboard);

module.exports = router;
