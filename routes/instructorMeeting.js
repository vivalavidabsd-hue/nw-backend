const express = require("express");
const router = express.Router();
const { auth, isInstructor } = require("../middleware/auth");
const {
  createMeeting,
  getMyMeetings,
  joinMeeting,
  endMeeting,
  deleteMeeting,
  getAllInstructors,
} = require("../controllers/instructorMeeting");

// Get all instructors (for participant picker)
router.get("/instructors", auth, isInstructor, getAllInstructors);

// Create a new meeting
router.post("/create", auth, isInstructor, createMeeting);

// Get my meetings (created or invited)
router.get("/my-meetings", auth, isInstructor, getMyMeetings);

// Join a meeting
router.post("/join", auth, isInstructor, joinMeeting);

// End a meeting (creator only)
router.post("/end", auth, isInstructor, endMeeting);

// Delete a meeting (creator only)
router.delete("/:meetingId", auth, isInstructor, deleteMeeting);

module.exports = router;
