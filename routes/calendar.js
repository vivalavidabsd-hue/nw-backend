const express = require("express");
const router = express.Router();
const CalendarEvent = require("../models/CalendarEvent");
const { auth, isInstructor, isAdmin, isStudent } = require("../middleware/auth");

// GET all events (all roles can read)
router.get("/events", auth, async (req, res) => {
  try {
    let filter = {};

    if (req.user.accountType === "Student") {
      // Students see all events (no filtering needed for now)
      filter = {};
    } else if (req.user.accountType === "Instructor") {
      // Instructors see all events
      filter = {};
    } else if (req.user.accountType === "Admin") {
      // Admins see all events
      filter = {};
    }

    const events = await CalendarEvent.find(filter)
      .populate("createdBy", "firstName lastName email image")
      .populate("courseId", "courseName")
      .sort({ startDate: 1 });

    res.status(200).json({
      success: true,
      data: events,
    });
  } catch (error) {
    console.error("Error fetching calendar events:", error);
    res.status(500).json({
      success: false,
      message: "Failed to fetch calendar events",
    });
  }
});

// POST create event (Instructors and Admins only)
router.post("/events", auth, async (req, res) => {
  try {
    const { title, type, description, startDate, endDate, color, courseId } = req.body;

    // Only instructors and admins can create events
    if (req.user.accountType === "Student") {
      return res.status(403).json({
        success: false,
        message: "Students cannot create calendar events",
      });
    }

    // Only admins can create holidays
    if (type === "holiday" && req.user.accountType !== "Admin") {
      return res.status(403).json({
        success: false,
        message: "Only admins can create holidays",
      });
    }

    if (!title || !type || !startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message: "Title, type, startDate, and endDate are required",
      });
    }

    const event = await CalendarEvent.create({
      title,
      type,
      description: description || "",
      startDate,
      endDate,
      color: color || "blue",
      createdBy: req.user.id,
      creatorRole: req.user.accountType,
      courseId: courseId || null,
    });

    const populated = await CalendarEvent.findById(event._id)
      .populate("createdBy", "firstName lastName email image")
      .populate("courseId", "courseName");

    res.status(201).json({
      success: true,
      data: populated,
    });
  } catch (error) {
    console.error("Error creating calendar event:", error);
    res.status(500).json({
      success: false,
      message: "Failed to create calendar event",
    });
  }
});

// PUT update event (Instructors can update their own, Admins can update any)
router.put("/events/:id", auth, async (req, res) => {
  try {
    const { id } = req.params;
    const { title, type, description, startDate, endDate, color, courseId } = req.body;

    if (req.user.accountType === "Student") {
      return res.status(403).json({
        success: false,
        message: "Students cannot update calendar events",
      });
    }

    const event = await CalendarEvent.findById(id);
    if (!event) {
      return res.status(404).json({
        success: false,
        message: "Event not found",
      });
    }

    // Instructors can only update their own events
    if (req.user.accountType === "Instructor" && event.createdBy.toString() !== req.user.id) {
      return res.status(403).json({
        success: false,
        message: "You can only update your own events",
      });
    }

    // Only admins can create/update holidays
    if (type === "holiday" && req.user.accountType !== "Admin") {
      return res.status(403).json({
        success: false,
        message: "Only admins can manage holidays",
      });
    }

    const updated = await CalendarEvent.findByIdAndUpdate(
      id,
      { title, type, description, startDate, endDate, color, courseId },
      { new: true, runValidators: true }
    )
      .populate("createdBy", "firstName lastName email image")
      .populate("courseId", "courseName");

    res.status(200).json({
      success: true,
      data: updated,
    });
  } catch (error) {
    console.error("Error updating calendar event:", error);
    res.status(500).json({
      success: false,
      message: "Failed to update calendar event",
    });
  }
});

// DELETE event (Instructors can delete their own, Admins can delete any)
router.delete("/events/:id", auth, async (req, res) => {
  try {
    const { id } = req.params;

    if (req.user.accountType === "Student") {
      return res.status(403).json({
        success: false,
        message: "Students cannot delete calendar events",
      });
    }

    const event = await CalendarEvent.findById(id);
    if (!event) {
      return res.status(404).json({
        success: false,
        message: "Event not found",
      });
    }

    // Instructors can only delete their own events
    if (req.user.accountType === "Instructor" && event.createdBy.toString() !== req.user.id) {
      return res.status(403).json({
        success: false,
        message: "You can only delete your own events",
      });
    }

    await CalendarEvent.findByIdAndDelete(id);

    res.status(200).json({
      success: true,
      message: "Event deleted successfully",
    });
  } catch (error) {
    console.error("Error deleting calendar event:", error);
    res.status(500).json({
      success: false,
      message: "Failed to delete calendar event",
    });
  }
});

module.exports = router;
