const mongoose = require("mongoose");

// Institute-wide holiday. Each document = one calendar day the institute is closed.
// date is stored as YYYY-MM-DD (server local) for simple membership checks.
const holidaySchema = new mongoose.Schema(
  {
    date: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    reason: {
      type: String,
      default: "NW Institute Holiday",
      trim: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Holiday", holidaySchema);
