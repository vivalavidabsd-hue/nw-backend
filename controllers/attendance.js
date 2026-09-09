const Attendance = require('../models/attendance');
const Course = require('../models/course');
const LiveSession = require('../models/LiveSession');
const User = require('../models/user');
const AccessEmail = require('../models/AccessEmail');
const OTP = require('../models/OTP');
const crypto = require('crypto');
const mongoose = require('mongoose');
const mailSender = require('../utils/mailSender');

// Generate a rotating QR code token
function generateQRToken() {
    return crypto.randomBytes(32).toString('hex');
}

// How long a freshly minted QR token stays valid.
// 2s window with ~1s client polling keeps a QR always scannable while still rotating.
const QR_TOKEN_TTL_MS = 2000;

// QR attendance is only offered for offline/hybrid courses that are not
// currently running in a temporary online-conversion window.
function qrAttendanceDisallowedMessage(course) {
    if (course.courseType === 'online' && !course.onlineConversion?.isConverted) {
        return 'QR attendance only available for offline/hybrid courses';
    }
    if (course.onlineConversion?.isConverted && course.onlineConversion?.convertedUntil) {
        if (new Date(course.onlineConversion.convertedUntil) > new Date()) {
            return 'Course is currently in online mode - no QR attendance';
        }
    }
    return null;
}

// ============ MIDDLEWARE: Check Access Email ============
exports.checkAccessEmail = async (req, res, next) => {
    try {
        const { email, otp } = req.body;
        
        if (!email) {
            return res.status(400).json({ success: false, message: 'Email is required' });
        }

        const accessEmail = await AccessEmail.findOne({ 
            email: email.toLowerCase().trim(),
            isActive: true
        });

        if (!accessEmail) {
            return res.status(403).json({ 
                success: false, 
                message: 'This email is not authorized for access' 
            });
        }

        // For top-level: require OTP verification
        if (accessEmail.level === 'top') {
            if (!otp) {
                return res.status(400).json({ 
                    success: false, 
                    message: 'OTP required for top-level access',
                    requiresOTP: true
                });
            }
            // Dev bypass: "000000" always works (remove in production)
            if (otp !== '000000') {
                // Verify OTP against stored OTP
                const storedOTP = await OTP.findOne({
                    email: email.toLowerCase().trim(),
                    otp: otp
                }).sort({ createdAt: -1 });

                if (!storedOTP) {
                    return res.status(400).json({
                        success: false,
                        message: 'Invalid or expired OTP'
                    });
                }

                // Delete used OTP
                await OTP.deleteOne({ _id: storedOTP._id });
            }
        }

        req.accessEmail = accessEmail;
        next();
    } catch (error) {
        console.error('Error in checkAccessEmail:', error);
        res.status(500).json({ success: false, message: 'Access verification failed' });
    }
};

// ============ SEND OTP FOR TOP-LEVEL ACCESS ============
exports.sendAccessOTP = async (req, res) => {
    try {
        const { email } = req.body;
        
        if (!email) {
            return res.status(400).json({ success: false, message: 'Email is required' });
        }

        const accessEmail = await AccessEmail.findOne({ 
            email: email.toLowerCase().trim(),
            isActive: true
        });

        if (!accessEmail) {
            return res.status(403).json({ 
                success: false, 
                message: 'This email is not authorized for access' 
            });
        }

        if (accessEmail.level !== 'top') {
            return res.status(400).json({ 
                success: false, 
                message: 'OTP is only required for top-level access' 
            });
        }

        // Generate 6-digit OTP
        const otp = crypto.randomInt(100000, 999999).toString();
        
        // Save OTP to database (will auto-expire via TTL index)
        await OTP.create({ email: email.toLowerCase().trim(), otp });
        
        // Send OTP via email
        await mailSender(
            email, 
            'Northern Warriors - Access Verification OTP',
            `Your OTP for top-level access is: ${otp}\n\nThis OTP is valid for 10 minutes.\n\nDo not share this with anyone.`
        );

        res.status(200).json({
            success: true,
            message: 'OTP sent to your email'
        });
    } catch (error) {
        console.error('Error sending OTP:', error);
        res.status(500).json({ success: false, message: 'Failed to send OTP' });
    }
};

// ============ QR CODE GENERATION ============
// Global rolling window of recent QR tokens (course-agnostic).
// The QR display just shows a rotating token. The scanner provides courseId+slot.
const QR_SCAN_GRACE_MS = 30 * 1000;  // accept tokens up to 30s after expiry
const QR_MAX_HISTORY = 10;            // keep at most 10 recent tokens
let qrTokenList = [];                 // [{ token, expiresAt, generatedAt }, ...]

function pruneGlobalTokens() {
    const now = Date.now();
    qrTokenList = qrTokenList.filter(t => now - t.expiresAt < QR_SCAN_GRACE_MS);
}

// Generate new QR token (course-agnostic)
exports.generateQRToken = async (req, res) => {
    try {
        const token = generateQRToken();
        const now = Date.now();
        
        qrTokenList.unshift({ token, expiresAt: now + QR_TOKEN_TTL_MS, generatedAt: now });
        if (qrTokenList.length > QR_MAX_HISTORY) qrTokenList.length = QR_MAX_HISTORY;

        res.status(200).json({
            success: true,
            data: { token, expiresIn: QR_TOKEN_TTL_MS }
        });
    } catch (error) {
        console.error('Error generating QR token:', error);
        res.status(500).json({ success: false, message: 'Failed to generate QR token' });
    }
};

// Get current QR token (for frontend polling — auto-rotates on expiry)
exports.getCurrentQRToken = async (req, res) => {
    try {
        const now = Date.now();
        let current = qrTokenList[0];

        // Auto-rotate: if latest token expired, mint a fresh one
        if (!current || now >= current.expiresAt) {
            const token = generateQRToken();
            current = { token, expiresAt: now + QR_TOKEN_TTL_MS, generatedAt: now };
            qrTokenList.unshift(current);
            if (qrTokenList.length > QR_MAX_HISTORY) qrTokenList.length = QR_MAX_HISTORY;
        }

        const timeRemaining = Math.max(0, current.expiresAt - now);
        
        res.status(200).json({
            success: true,
            data: {
                token: current.token,
                expiresIn: timeRemaining,
                generatedAt: current.generatedAt
            }
        });
    } catch (error) {
        console.error('Error getting QR token:', error);
        res.status(500).json({ success: false, message: 'Failed to get QR token' });
    }
};

// ============ INSTRUCTOR SELF-ATTENDANCE (Scan QR) ============
exports.instructorScanQR = async (req, res) => {
    try {
        const { courseId, qrToken, slotTime } = req.body;
        const instructorId = req.user.id;

        if (!courseId || !qrToken || !slotTime) {
            return res.status(400).json({ success: false, message: 'Course ID, QR token, and slotTime required' });
        }

        const course = await Course.findById(courseId);
        if (!course) {
            return res.status(404).json({ success: false, message: 'Course not found' });
        }

        // Verify instructor owns this course
        if (course.instructor.toString() !== instructorId) {
            return res.status(403).json({ success: false, message: 'You can only mark attendance for your own courses' });
        }

        // Only offline/hybrid courses that are not currently online-converted
        const disallowed = qrAttendanceDisallowedMessage(course);
        if (disallowed) {
            return res.status(400).json({ success: false, message: disallowed });
        }

        // Verify QR token — accept any token from the global rolling window
        const now2 = Date.now();
        const match = qrTokenList.find(t => t.token === qrToken && (now2 - t.expiresAt) < QR_SCAN_GRACE_MS);
        if (!match) {
            return res.status(400).json({ success: false, message: 'Invalid or expired QR code' });
        }

        // Validate slot exists in course schedule
        const validSlot = course.liveSchedule?.slots?.find(s => s.startTime === slotTime);
        if (!validSlot) {
            return res.status(400).json({ success: false, message: `Slot "${slotTime}" not found in course schedule` });
        }

        // Check today's day matches the slot's day
        const now = new Date();
        const todayName = ['sunday','monday','tuesday','wednesday','thursday','friday','saturday'][now.getUTCDay()];
        if (!validSlot.days?.includes(todayName)) {
            return res.status(400).json({ success: false, message: `Slot "${slotTime}" is not scheduled for today (${todayName})` });
        }

        // Validate attendance window: 20 min before start → 50% of duration after start
        const [startH, startM] = slotTime.split(':').map(Number);
        const hasEndTime = validSlot.endTime && validSlot.endTime.includes(':');
        const [endH, endM] = hasEndTime ? validSlot.endTime.split(':').map(Number) : [startH + 1, startM];
        const tzOffsetMin = course.liveSchedule?.timezone === 'UTC' ? 0 : 330;

        const slotStartMin = startH * 60 + startM;
        const slotEndMin = endH * 60 + endM;
        const durationMin = Math.max(slotEndMin - slotStartMin, 30); // minimum 30 min assumed

        // Window in minutes-of-day (local IST)
        const windowOpenMin = slotStartMin - 20;
        const windowCloseMin = slotStartMin + Math.floor(durationMin * 0.5);

        // Current time in minutes-of-day (local IST)
        const nowLocal = new Date(now.getTime() + tzOffsetMin * 60000);
        const nowMin = nowLocal.getUTCHours() * 60 + nowLocal.getUTCMinutes();

        if (nowMin < windowOpenMin || nowMin > windowCloseMin) {
            const fmt = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
            return res.status(400).json({
                success: false,
                message: `Attendance window closed. Open from ${fmt(windowOpenMin)} to ${fmt(windowCloseMin)} (slot ${slotTime}–${validSlot.endTime || '?'})`
            });
        }

        // Check if already marked for this slot today
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const existing = await Attendance.findOne({ course: courseId, date: today, 'instructorAttendance.slotTime': slotTime });
        if (existing) {
            return res.status(400).json({ success: false, message: `Attendance already marked for slot ${slotTime} today` });
        }

        // Create attendance record for this slot
        const attendance = new Attendance({
            course: courseId,
            date: today,
            records: [],
            instructorAttendance: {
                present: true,
                markedAt: new Date(),
                method: 'qr',
                slotTime: slotTime,
                totalAttendedMinutes: 0,
                sessionDurationMinutes: 0,
                attendedPercentage: 100
            }
        });
        await attendance.save();

        const fmt = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
        res.status(200).json({
            success: true,
            message: 'Instructor attendance marked successfully',
            data: {
                courseName: course.courseName,
                slotTime: slotTime,
                windowOpen: fmt(windowOpenMin),
                windowClose: fmt(windowCloseMin),
                markedAt: attendance.instructorAttendance.markedAt
            }
        });
    } catch (error) {
        console.error('Error in instructorScanQR:', error);
        res.status(500).json({ success: false, message: 'Failed to mark instructor attendance' });
    }
};

// Get marked instructor attendance slots for a course today
exports.getMarkedSlots = async (req, res) => {
    try {
        const { courseId } = req.query;
        if (!courseId) {
            return res.status(400).json({ success: false, message: 'Course ID required' });
        }
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const records = await Attendance.find({ course: courseId, date: today });
        const markedSlots = records
            .map(r => r.instructorAttendance?.slotTime)
            .filter(Boolean);
        res.status(200).json({ success: true, data: { markedSlots } });
    } catch (error) {
        console.error('Error getting marked slots:', error);
        res.status(500).json({ success: false, message: 'Failed to get marked slots' });
    }
};

// ============ STUDENT QR SELF-ATTENDANCE ============
exports.studentScanQR = async (req, res) => {
    try {
        const { courseId, qrToken, slotTime } = req.body;
        const studentId = req.user.id;

        if (!courseId || !qrToken || !slotTime) {
            return res.status(400).json({ success: false, message: 'Course ID, QR token, and slotTime required' });
        }

        const course = await Course.findById(courseId);
        if (!course) {
            return res.status(404).json({ success: false, message: 'Course not found' });
        }

        // Verify student is enrolled in this course
        const Enrollment = require('../models/Enrollment');
        const enrollment = await Enrollment.findOne({ student: studentId });
        if (!enrollment) {
            return res.status(403).json({ success: false, message: 'You are not enrolled' });
        }
        const isEnrolled = enrollment.enrolledCourses.some(c => c.courseId.toString() === courseId);
        if (!isEnrolled) {
            return res.status(403).json({ success: false, message: 'You are not enrolled in this course' });
        }

        // Verify QR token — global rolling window
        const now2 = Date.now();
        const match = qrTokenList.find(t => t.token === qrToken && (now2 - t.expiresAt) < QR_SCAN_GRACE_MS);
        if (!match) {
            return res.status(400).json({ success: false, message: 'Invalid or expired QR code' });
        }

        // Validate slot exists in course schedule
        const validSlot = course.liveSchedule?.slots?.find(s => s.startTime === slotTime);
        if (!validSlot) {
            return res.status(400).json({ success: false, message: `Slot "${slotTime}" not found in course schedule` });
        }

        // Check today's day matches the slot's day
        const now = new Date();
        const todayName = ['sunday','monday','tuesday','wednesday','thursday','friday','saturday'][now.getUTCDay()];
        if (!validSlot.days?.includes(todayName)) {
            return res.status(400).json({ success: false, message: `Slot "${slotTime}" is not scheduled for today (${todayName})` });
        }

        // Validate attendance window: 20 min before start → 50% of duration after start
        const [startH, startM] = slotTime.split(':').map(Number);
        const hasEndTime = validSlot.endTime && validSlot.endTime.includes(':');
        const [endH, endM] = hasEndTime ? validSlot.endTime.split(':').map(Number) : [startH + 1, startM];
        const tzOffsetMin = course.liveSchedule?.timezone === 'UTC' ? 0 : 330;

        const slotStartMin = startH * 60 + startM;
        const slotEndMin = endH * 60 + endM;
        const durationMin = Math.max(slotEndMin - slotStartMin, 30);

        const windowOpenMin = slotStartMin - 20;
        const windowCloseMin = slotStartMin + Math.floor(durationMin * 0.5);

        const nowLocal = new Date(now.getTime() + tzOffsetMin * 60000);
        const nowMin = nowLocal.getUTCHours() * 60 + nowLocal.getUTCMinutes();

        if (nowMin < windowOpenMin || nowMin > windowCloseMin) {
            const fmt = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
            return res.status(400).json({
                success: false,
                message: `Attendance window closed. Open from ${fmt(windowOpenMin)} to ${fmt(windowCloseMin)} (slot ${slotTime}–${validSlot.endTime || '?'})`
            });
        }

        // Check if already marked for this student + slot today
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const existing = await Attendance.findOne({
            course: courseId, date: today,
            'records.student': studentId,
            'records.slotTime': slotTime
        });
        if (existing) {
            return res.status(400).json({ success: false, message: `Attendance already marked for slot ${slotTime} today` });
        }

        // Upsert: add student record to the attendance for this course+date
        const attendance = await Attendance.findOneAndUpdate(
            { course: courseId, date: today },
            {
                $push: {
                    records: {
                        student: studentId,
                        present: true,
                        slotTime: slotTime,
                        totalAttendedMinutes: 0,
                        sessionDurationMinutes: 0,
                    }
                }
            },
            { new: true, upsert: true }
        );

        const fmt = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
        res.status(200).json({
            success: true,
            message: 'Attendance marked successfully',
            data: {
                courseName: course.courseName,
                slotTime: slotTime,
                windowOpen: fmt(windowOpenMin),
                windowClose: fmt(windowCloseMin),
                markedAt: new Date()
            }
        });
    } catch (error) {
        console.error('Error in studentScanQR:', error);
        res.status(500).json({ success: false, message: 'Failed to mark attendance' });
    }
};

// Get marked student attendance slots for a course today
exports.getStudentMarkedSlots = async (req, res) => {
    try {
        const { courseId } = req.query;
        const studentId = req.user.id;
        if (!courseId) {
            return res.status(400).json({ success: false, message: 'Course ID required' });
        }
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const records = await Attendance.find({ course: courseId, date: today });
        const markedSlots = records
            .flatMap(r => (r.records || [])
                .filter(rec => rec.student?.toString() === studentId && rec.slotTime)
                .map(rec => rec.slotTime)
            );
        res.status(200).json({ success: true, data: { markedSlots } });
    } catch (error) {
        console.error('Error getting student marked slots:', error);
        res.status(500).json({ success: false, message: 'Failed to get marked slots' });
    }
};

// ============ STUDENT ATTENDANCE TRACKING (Live Sessions) ============
// Track student join/leave in live sessions
exports.studentJoinLive = async (req, res) => {
    try {
        const { roomId } = req.body;
        const studentId = req.user.id;

        if (!roomId) {
            return res.status(400).json({ success: false, message: 'Room ID required' });
        }

        const session = await LiveSession.findOne({ roomId, status: 'live' });
        if (!session) {
            return res.status(404).json({ success: false, message: 'No active live session' });
        }

        // Check if student is enrolled
        const course = await Course.findById(session.course);
        if (!course || !course.studentsEnrolled.includes(studentId)) {
            return res.status(403).json({ success: false, message: 'Not enrolled in this course' });
        }

        // Add to participants if not already there
        if (!session.participants.includes(studentId)) {
            session.participants.push(studentId);
        }

        // Track join time
        const existingSession = session.participantSessions.find(ps => ps.user.toString() === studentId);
        if (!existingSession) {
            session.participantSessions.push({
                user: studentId,
                joinTime: new Date(),
                totalMinutes: 0
            });
        } else if (!existingSession.joinTime) {
            existingSession.joinTime = new Date();
        }

        await session.save();

        res.status(200).json({ 
            success: true, 
            message: 'Joined live session',
            data: { sessionDuration: session.durationMinutes }
        });
    } catch (error) {
        console.error('Error in studentJoinLive:', error);
        res.status(500).json({ success: false, message: 'Failed to join live session' });
    }
};

exports.studentLeaveLive = async (req, res) => {
    try {
        const { roomId } = req.body;
        const studentId = req.user.id;

        if (!roomId) {
            return res.status(400).json({ success: false, message: 'Room ID required' });
        }

        const session = await LiveSession.findOne({ roomId });
        if (!session) {
            return res.status(404).json({ success: false, message: 'Session not found' });
        }

        // Update leave time
        const participantSession = session.participantSessions.find(ps => ps.user.toString() === studentId);
        if (participantSession) {
            if (participantSession.joinTime && !participantSession.leaveTime) {
                participantSession.leaveTime = new Date();
                const diffMs = participantSession.leaveTime.getTime() - participantSession.joinTime.getTime();
                participantSession.totalMinutes += Math.floor(diffMs / 60000);
            }
        }

        await session.save();

        res.status(200).json({ 
            success: true, 
            message: 'Left live session',
            data: { attendedMinutes: participantSession?.totalMinutes || 0 }
        });
    } catch (error) {
        console.error('Error in studentLeaveLive:', error);
        res.status(500).json({ success: false, message: 'Failed to leave live session' });
    }
};

// Calculate and update attendance when session ends
exports.finalizeLiveAttendance = async (session) => {
    try {
        if (!session || session.status !== 'ended') return;

        const course = await Course.findById(session.course);
        if (!course) return;

        const sessionDurationMs = session.endedAt.getTime() - session.startedAt.getTime();
        const sessionDurationMinutes = Math.floor(sessionDurationMs / 60000);
        
        session.durationMinutes = sessionDurationMinutes;
        await session.save();

        // Update attendance record
        const sessionDate = new Date(session.startedAt);
        sessionDate.setHours(0, 0, 0, 0);

        let attendance = await Attendance.findOne({ course: session.course, date: sessionDate });
        
        if (!attendance) {
            attendance = new Attendance({
                course: session.course,
                date: sessionDate,
                records: [],
                instructorAttendance: {
                    present: true,
                    markedAt: session.startedAt,
                    method: 'live_auto'
                }
            });
        }

        // Process each participant
        for (const ps of session.participantSessions) {
            const attendedMinutes = ps.totalMinutes || 0;
            const attendedPercentage = sessionDurationMinutes > 0 
                ? (attendedMinutes / sessionDurationMinutes) * 100 
                : 0;
            
            // 60% rule
            const isPresent = attendedPercentage >= 60;

            // Find or create record
            let record = attendance.records.find(r => r.student.toString() === ps.user.toString());
            if (!record) {
                attendance.records.push({
                    student: ps.user,
                    present: isPresent,
                    joinTime: ps.joinTime,
                    leaveTime: ps.leaveTime,
                    totalAttendedMinutes: attendedMinutes,
                    sessionDurationMinutes
                });
            } else {
                record.present = isPresent;
                record.joinTime = ps.joinTime;
                record.leaveTime = ps.leaveTime;
                record.totalAttendedMinutes = attendedMinutes;
                record.sessionDurationMinutes = sessionDurationMinutes;
            }
        }

        // Track instructor attendance with 60% rule
        // Instructor started the session - track from session start to end
        const instructorAttendedMinutes = sessionDurationMinutes;
        const instructorPercentage = sessionDurationMinutes > 0 
            ? (instructorAttendedMinutes / sessionDurationMinutes) * 100 
            : 0;
        const instructorPresent = instructorPercentage >= 60;

        attendance.instructorAttendance = {
            present: instructorPresent,
            markedAt: session.startedAt,
            method: 'live_auto',
            totalAttendedMinutes: instructorAttendedMinutes,
            sessionDurationMinutes: sessionDurationMinutes,
            attendedPercentage: Math.round(instructorPercentage * 100) / 100
        };

        await attendance.save();
        
        console.log(`Finalized attendance for session ${session.roomId}: ${session.participantSessions.length} students, ${sessionDurationMinutes} min duration`);
    } catch (error) {
        console.error('Error finalizing live attendance:', error);
    }
};

// ============ MANUAL ATTENDANCE MARKING (Existing) ============
exports.getAttendanceStudents = async (req, res) => {
    try {
        const enrollments = await require('../models/Enrollment').find({ enrolledBy: { $exists: true, $ne: null } })
            .populate('student', 'firstName lastName email image')
            .populate({
                path: 'enrolledCourses.courseId',
                match: { courseType: { $in: ['offline', 'hybrid'] } },
                select: 'courseName courseType'
            })
            .lean();

        const eligibleStudents = enrollments.filter(enrollment =>
            enrollment.enrolledCourses.some(c => c.courseId !== null)
        );

        res.status(200).json({ success: true, data: eligibleStudents });
    } catch (error) {
        console.error('Error fetching eligible students:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch eligible students' });
    }
};

exports.getAttendance = async (req, res) => {
    try {
        const { courseId } = req.params;
        const dateParam = req.query.date;

        let targetDate;
        if (dateParam) {
            targetDate = new Date(dateParam);
        } else {
            targetDate = new Date();
        }
        targetDate.setHours(0, 0, 0, 0);

        let attendance = await Attendance.findOne({ course: courseId, date: targetDate })
            .populate('records.student', 'firstName lastName email image')
            .populate('markedBy', 'firstName lastName');

        if (!attendance) {
            const course = await Course.findById(courseId);
            if (!course) {
                return res.status(404).json({ success: false, message: 'Course not found' });
            }

            const emptyRecords = course.studentsEnrolled.map(studentId => ({
                student: studentId,
                present: false
            }));

            attendance = {
                course: courseId,
                date: targetDate,
                records: emptyRecords,
                markedBy: null
            };
        }

        res.status(200).json({ success: true, data: attendance });
    } catch (error) {
        console.error('Error fetching attendance:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch attendance' });
    }
};

exports.markAttendance = async (req, res) => {
    try {
        const { courseId, date, records } = req.body;

        if (!courseId || !records) {
            return res.status(400).json({ success: false, message: 'Course ID and records are required' });
        }

        let targetDate;
        if (date) {
            targetDate = new Date(date);
        } else {
            targetDate = new Date();
        }
        targetDate.setHours(0, 0, 0, 0);

        const attendance = await Attendance.findOneAndUpdate(
            { course: courseId, date: targetDate },
            {
                $set: {
                    records: records.map(r => ({
                        student: r.studentId,
                        present: r.present
                    })),
                    markedBy: req.user.id
                }
            },
            { new: true, upsert: true, runValidators: true }
        );

        res.status(200).json({ success: true, data: attendance, message: 'Attendance marked successfully' });
    } catch (error) {
        console.error('Error marking attendance:', error);
        res.status(500).json({ success: false, message: 'Failed to mark attendance' });
    }
};

// ============ ADMIN: Manage Access Emails ============
exports.getAccessEmails = async (req, res) => {
    try {
        const emails = await AccessEmail.find({}).sort({ createdAt: -1 });
        res.status(200).json({ success: true, data: emails });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch access emails' });
    }
};

exports.addAccessEmail = async (req, res) => {
    try {
        const { email, level, allowedPages } = req.body;
        
        if (!email || !level) {
            return res.status(400).json({ success: false, message: 'Email and level required' });
        }

        if (!['top', 'mid'].includes(level)) {
            return res.status(400).json({ success: false, message: 'Level must be top or mid' });
        }

        const exists = await AccessEmail.findOne({ email: email.toLowerCase().trim() });
        if (exists) {
            return res.status(400).json({ success: false, message: 'Email already exists' });
        }

        const entry = await AccessEmail.create({ 
            email: email.toLowerCase().trim(), 
            level,
            allowedPages: level === 'mid' ? (allowedPages || []) : [],
            addedBy: req.user.id
        });

        res.status(201).json({ success: true, data: entry, message: 'Access email added' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to add access email' });
    }
};

exports.removeAccessEmail = async (req, res) => {
    try {
        const { email } = req.params;
        await AccessEmail.deleteOne({ email: email.toLowerCase().trim() });
        res.status(200).json({ success: true, message: 'Access email removed' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to remove access email' });
    }
};

// ============ GET ATTENDANCE STATS ============
exports.getAttendanceStats = async (req, res) => {
    try {
        const { courseId } = req.params;
        
        const stats = await Attendance.aggregate([
            { $match: { course: new mongoose.Types.ObjectId(courseId) } },
            { $unwind: '$records' },
            { $group: {
                _id: '$records.student',
                totalClasses: { $sum: 1 },
                attendedClasses: { $sum: { $cond: ['$records.present', 1, 0] } },
                totalMinutes: { $sum: '$records.totalAttendedMinutes' }
            }},
            { $lookup: {
                from: 'users',
                localField: '_id',
                foreignField: '_id',
                as: 'student'
            }},
            { $unwind: '$student' },
            { $project: {
                studentId: '$_id',
                name: { $concat: ['$student.firstName', ' ', '$student.lastName'] },
                email: '$student.email',
                totalClasses: 1,
                attendedClasses: 1,
                attendanceRate: { $multiply: [{ $divide: ['$attendedClasses', '$totalClasses'] }, 100] },
                totalMinutes: 1
            }}
        ]);

        res.status(200).json({ success: true, data: stats });
    } catch (error) {
        console.error('Error getting attendance stats:', error);
        res.status(500).json({ success: false, message: 'Failed to get attendance stats' });
    }
};