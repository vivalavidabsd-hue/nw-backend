const express = require("express");
const router = express.Router();

const { auth, isInstructor, isStudent } = require("../middleware/auth");

const {
  goLive,
  endLiveSession,
  getMyLiveSessions,
  getInstructorLiveCourses,
  joinLiveSession,
  getStudentLiveSessions,
  getStudentLiveCourses,
  checkLiveStatus,
  convertToOnline,
  checkSessionStatus,
  notifyGoLive,
  liveHeartbeat,
} = require("../controllers/liveSession");

// ============ INSTRUCTOR ROUTES ============
router.post("/go-live", auth, isInstructor, goLive);
router.post("/notify-go-live", auth, isInstructor, notifyGoLive);
router.post("/convert-to-online", auth, isInstructor, convertToOnline);
router.post("/end-session", auth, isInstructor, endLiveSession);
router.get("/my-sessions", auth, isInstructor, getMyLiveSessions);
router.get("/instructor-live-courses", auth, isInstructor, getInstructorLiveCourses);

// ============ STUDENT ROUTES ============
router.post("/join", auth, isStudent, joinLiveSession);
router.get("/student-sessions", auth, isStudent, getStudentLiveSessions);
router.get("/student-live-courses", auth, isStudent, getStudentLiveCourses);

// ============ ANY AUTHENTICATED USER ============
router.post("/check-status", auth, checkLiveStatus);
router.get("/status/:roomId", auth, checkSessionStatus);
router.post("/heartbeat", auth, liveHeartbeat);

module.exports = router;
