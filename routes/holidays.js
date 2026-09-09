const express = require("express");
const router = express.Router();

const { auth, isAdmin } = require("../middleware/auth");
const {
  listHolidays,
  addHolidays,
  removeHoliday,
} = require("../controllers/holidays");

// ============ ADMIN ONLY (holiday management) ============
router.get("/", auth, isAdmin, listHolidays);
router.post("/", auth, isAdmin, addHolidays);
router.delete("/:date", auth, isAdmin, removeHoliday);

module.exports = router;
