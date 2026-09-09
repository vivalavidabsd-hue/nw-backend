const Holiday = require("../models/Holiday");

// Local YYYY-MM-DD for an input (Date or string) — used to normalise form inputs.
const localDateKey = (d) => {
  const date = new Date(d);
  if (Number.isNaN(date.getTime())) return null;
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
};

// ============ GET all holidays (newest first) ============
exports.listHolidays = async (req, res) => {
  try {
    const holidays = await Holiday.find({}).sort({ date: -1 }).lean();
    return res.status(200).json({
      success: true,
      data: holidays,
    });
  } catch (error) {
    console.error("Error in listHolidays:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch holidays",
      error: error.message,
    });
  }
};

// ============ POST one or more holidays ============
// body: { dates: ["YYYY-MM-DD", ...], reason?: string }
exports.addHolidays = async (req, res) => {
  try {
    const { dates, reason } = req.body;

    if (!Array.isArray(dates) || dates.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Provide at least one date (YYYY-MM-DD)",
      });
    }

    const cleaned = [];
    for (const raw of dates) {
      const key = localDateKey(raw);
      if (!key) {
        return res.status(400).json({
          success: false,
          message: `Invalid date: ${raw} (expected YYYY-MM-DD)`,
        });
      }
      cleaned.push(key);
    }

    const docs = [...new Set(cleaned)].map((date) => ({
      date,
      reason: (reason && String(reason).trim()) || "NW Institute Holiday",
      createdBy: req.user.id,
    }));

    // bulkWrite with upsert so re-adding an existing date is idempotent
    await Holiday.bulkWrite(
      docs.map((doc) => ({
        updateOne: {
          filter: { date: doc.date },
          update: { $set: doc },
          upsert: true,
        },
      }))
    );

    return res.status(200).json({
      success: true,
      message: `${docs.length} holiday${docs.length > 1 ? "s" : ""} saved`,
      data: docs.map((d) => d.date),
    });
  } catch (error) {
    console.error("Error in addHolidays:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to save holidays",
      error: error.message,
    });
  }
};

// ============ DELETE a holiday by date ============
exports.removeHoliday = async (req, res) => {
  try {
    const { date } = req.params;
    const key = localDateKey(date);
    if (!key) {
      return res.status(400).json({
        success: false,
        message: "Invalid date (expected YYYY-MM-DD)",
      });
    }

    const deleted = await Holiday.findOneAndDelete({ date: key });
    if (!deleted) {
      return res.status(404).json({
        success: false,
        message: "No holiday found for that date",
      });
    }

    return res.status(200).json({
      success: true,
      message: `Holiday removed for ${key}`,
      data: { date: key },
    });
  } catch (error) {
    console.error("Error in removeHoliday:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to remove holiday",
      error: error.message,
    });
  }
};
