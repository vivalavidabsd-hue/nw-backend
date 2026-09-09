const express = require('express');
const router = express.Router();

const { auth, isInstructor, isStudent } = require('../middleware/auth');

const {
    getStudentPerformance,
    getInstructorPerformance,
    getInstructorCoursePerformance,
    getInstructorStudentPerformance
} = require('../controllers/performance');

// ============ STUDENT PERFORMANCE ============
router.get('/student', auth, isStudent, getStudentPerformance);

// ============ INSTRUCTOR PERFORMANCE ============
router.get('/instructor', auth, isInstructor, getInstructorPerformance);
router.get('/instructor/course/:courseId', auth, isInstructor, getInstructorCoursePerformance);
router.get('/instructor/student/:studentId', auth, isInstructor, getInstructorStudentPerformance);

module.exports = router;