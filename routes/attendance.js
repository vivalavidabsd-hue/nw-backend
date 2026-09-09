const express = require('express');
const router = express.Router();

const { auth, isInstructor, isAdmin, isStudent } = require('../middleware/auth');

const {
    // Access control
    checkAccessEmail,
    sendAccessOTP,
    
    // QR Code
    generateQRToken,
    getCurrentQRToken,
    
    // Instructor self-attendance
    instructorScanQR,
    getMarkedSlots,
    
    // Student self-attendance (QR)
    studentScanQR,
    getStudentMarkedSlots,
    
    // Student live attendance
    studentJoinLive,
    studentLeaveLive,
    
    // Manual attendance
    getAttendanceStudents,
    getAttendance,
    markAttendance,
    
    // Admin access emails
    getAccessEmails,
    addAccessEmail,
    removeAccessEmail,
    
    // Stats
    getAttendanceStats
} = require('../controllers/attendance');

// ============ ACCESS CONTROL ============
router.post('/access/verify', checkAccessEmail, (req, res) => {
    res.status(200).json({ 
        success: true, 
        message: 'Access granted',
        data: { level: req.accessEmail.level, allowedPages: req.accessEmail.allowedPages }
    });
});
router.post('/access/send-otp', sendAccessOTP);

// ============ QR CODE MANAGEMENT ============
router.post('/qr/generate', auth, isInstructor, generateQRToken);
router.get('/qr/current', auth, isInstructor, getCurrentQRToken);

// ============ INSTRUCTOR SELF-ATTENDANCE ============
router.post('/instructor/scan-qr', auth, isInstructor, instructorScanQR);
router.get('/instructor/marked-slots', auth, isInstructor, getMarkedSlots);

// ============ STUDENT SELF-ATTENDANCE (QR) ============
router.post('/student/scan-qr', auth, isStudent, studentScanQR);
router.get('/student/marked-slots', auth, isStudent, getStudentMarkedSlots);

// ============ STUDENT LIVE ATTENDANCE ============
router.post('/student/join-live', auth, studentJoinLive);
router.post('/student/leave-live', auth, studentLeaveLive);

// ============ MANUAL ATTENDANCE (Existing) ============
router.get('/students', auth, isInstructor, getAttendanceStudents);

// ============ ADMIN/INSTRUCTOR: ACCESS EMAILS (must come before /:courseId) ============
router.get('/access-emails', auth, (req, res, next) => {
    if (req.user.accountType === 'Instructor' || req.user.accountType === 'Admin') {
        next();
    } else {
        res.status(403).json({ success: false, message: 'Instructor or Admin access required' });
    }
}, getAccessEmails);
router.post('/access-emails', auth, isAdmin, addAccessEmail);
router.delete('/access-emails/:email', auth, isAdmin, removeAccessEmail);

// ============ MANUAL ATTENDANCE (Existing) ============
router.get('/:courseId', auth, isInstructor, getAttendance);
router.post('/mark', auth, isInstructor, markAttendance);

// ============ STATS ============
router.get('/stats/:courseId', auth, isInstructor, getAttendanceStats);

module.exports = router;