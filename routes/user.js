const express = require('express');
const router = express.Router();
const ApprovedInstructorEmail = require('../models/ApprovedInstructorEmail');

// Controllers
const {
    signup,
    login,
    sendOTP,
    changePassword
} = require('../controllers/auth');

// Resetpassword controllers
const {
    resetPasswordToken,
    resetPassword,
} = require('../controllers/resetPassword');


// Middleware
const { auth, isAdmin } = require('../middleware/auth');
const { getAllStudents, getAllInstructors } = require('../controllers/profile');
const { contactUs } = require('../controllers/contactUs');


// Routes for Login, Signup, and Authentication

// ********************************************************************************************************
//                                      Authentication routes
// ********************************************************************************************************

// Route for user signup
router.post('/signup', signup);

// Route for user login
router.post('/login', login);

// Route for sending OTP to the user's email
router.post('/sendotp', sendOTP);

// Route for Changing the password
router.post('/changepassword', auth, changePassword);



// ********************************************************************************************************
//                                      Reset Password
// ********************************************************************************************************

// Route for generating a reset password token
router.post('/reset-password-token', resetPasswordToken);

// Route for resetting user's password after verification
router.post("/reset-password", resetPassword)


// ********************************************************************************************************
//                                     Only for Admin - getAllStudents & getAllInstructors
// ********************************************************************************************************

router.get("/all-students", auth, isAdmin, getAllStudents)
router.get("/all-instructors", auth, isAdmin, getAllInstructors)

// Contact form
router.post("/contact", contactUs)

// Check if email is approved for instructor signup (public, no auth)
router.post("/check-instructor-approval", async (req, res) => {
    try {
        const { email } = req.body;
        if (!email) return res.status(400).json({ success: false, message: "Email is required" });
        const isApproved = await ApprovedInstructorEmail.findOne({ email: email.toLowerCase().trim() });
        if (!isApproved) {
            return res.status(403).json({ success: false, message: "You are not authorized to register as an instructor. Please contact the administration for approval." });
        }
        res.status(200).json({ success: true, message: "Email approved" });
    } catch (error) {
        console.error("Instructor approval check error:", error);
        res.status(500).json({ success: false, message: "Validation failed" });
    }
});
// ********************************************************************************************************
//                             Approved Instructor Emails (Admin only)
// ********************************************************************************************************

// Get all approved instructor emails
router.get("/approved-instructors", auth, isAdmin, async (req, res) => {
    try {
        const emails = await ApprovedInstructorEmail.find({}).sort({ createdAt: -1 });
        res.status(200).json({ success: true, data: emails });
    } catch (error) {
        res.status(500).json({ success: false, message: "Failed to fetch approved emails" });
    }
});

// Add an approved instructor email
router.post("/approved-instructors", auth, isAdmin, async (req, res) => {
    try {
        const { email } = req.body;
        if (!email) return res.status(400).json({ success: false, message: "Email is required" });
        const exists = await ApprovedInstructorEmail.findOne({ email: email.toLowerCase().trim() });
        if (exists) return res.status(400).json({ success: false, message: "Email already approved" });
        const entry = await ApprovedInstructorEmail.create({ email: email.toLowerCase().trim(), addedBy: req.user.id });
        res.status(201).json({ success: true, data: entry, message: "Email approved successfully" });
    } catch (error) {
        res.status(500).json({ success: false, message: "Failed to add email" });
    }
});

// Remove an approved instructor email
router.delete("/approved-instructors/:email", auth, isAdmin, async (req, res) => {
    try {
        const { email } = req.params;
        await ApprovedInstructorEmail.deleteOne({ email: email.toLowerCase().trim() });
        res.status(200).json({ success: true, message: "Email removed from approved list" });
    } catch (error) {
        res.status(500).json({ success: false, message: "Failed to remove email" });
    }
});



// Enroll Student (Instructor only)
const User = require('../models/user');
const OTP = require("../models/OTP");
const mailSender = require("../utils/mailSender");
const Profile = require('../models/profile');
const Enrollment = require('../models/Enrollment');
const bcrypt = require('bcrypt');

router.post("/enroll-student", auth, async (req, res) => {
    try {
        if (req.user.accountType !== "Instructor") {
            return res.status(403).json({ success: false, message: "Only instructors can enroll students" });
        }

        const {
            firstName, lastName, email, dob, gender, bloodGroup, phone,
            nationality, category,
            address, city, state, pincode,
            fatherStatus, fatherOccupation, fatherServedDefense, fatherServiceType, fatherIsMartyr,
            motherName, motherOccupation, motherPhone,
            lastSchool, lastClass, percentage,
            priorAttempts, attemptsCount, lastAttemptYear, ssbAttempted, ssbResult, ssbCenter,
            nccCertificate, sportsAchievement,
            discountPercentage, discountBreakdown,
            emergencyContact, emergencyRelation,
            isExDefence, isMartyrChild, firstGenerationLearner, anyMedicalCondition,
            regNumber, password
        } = req.body;

        const existingUser = await User.findOne({ email });
        if (existingUser) {
            return res.status(400).json({ success: false, message: "A user with this email already exists" });
        }

        const profileDetails = await Profile.create({
            gender: gender || null,
            dateOfBirth: dob || null,
            about: null,
            contactNumber: phone || null,
        });

        const hashedPassword = await bcrypt.hash(password, 10);

        const user = await User.create({
            firstName,
            lastName,
            email,
            password: hashedPassword,
            accountType: "Student",
            additionalDetails: profileDetails._id,
            approved: true,
            image: `https://api.dicebear.com/5.x/initials/svg?seed=${firstName} ${lastName}`,
        });

        // Save enrollment details
        const enrollment = await Enrollment.create({
            regNumber,
            student: user._id,
            email,
            firstName, lastName, dob, gender, bloodGroup, phone,
            nationality, category,
            address, city, state, pincode,
            fatherStatus, fatherOccupation, fatherServedDefense, fatherServiceType, fatherIsMartyr,
            motherName, motherOccupation, motherPhone,
            lastSchool, lastClass, percentage,
            priorAttempts, attemptsCount, lastAttemptYear, ssbAttempted, ssbResult, ssbCenter,
            nccCertificate, sportsAchievement,
            discountPercentage: discountPercentage || 0,
            discountBreakdown: discountBreakdown || [],
            isExDefence, isMartyrChild, firstGenerationLearner, anyMedicalCondition,
            emergencyContact, emergencyRelation,
            enrolledBy: req.user.id,
        });

        res.status(201).json({
            success: true,
            message: "Student enrolled successfully",
            data: {
                userId: user._id,
                email: user.email,
                regNumber,
                enrollmentId: enrollment._id,
            }
        });
    } catch (error) {
        console.error("Error enrolling student:", error);
        res.status(500).json({ success: false, message: "Failed to enroll student" });
    }
});

// Get student's enrollment details
router.get("/enrollment-details", auth, async (req, res) => {
    try {
        const enrollment = await Enrollment.findOne({ student: req.user.id }).lean();
        if (!enrollment) {
            return res.status(404).json({ success: false, message: "No enrollment found" });
        }
        res.status(200).json({ success: true, data: enrollment });
    } catch (error) {
        console.error("Error fetching enrollment:", error);
        res.status(500).json({ success: false, message: "Failed to fetch enrollment details" });
    }
});

// Update enrollment with course purchase
router.post("/enrollment/add-course", auth, async (req, res) => {
    try {
        const { courseId, courseName, amount, paymentMethod } = req.body;
        const enrollment = await Enrollment.findOne({ student: req.user.id });
        if (!enrollment) {
            return res.status(404).json({ success: false, message: "No enrollment found" });
        }
        
        // Check if already enrolled
        const alreadyEnrolled = enrollment.enrolledCourses.find(c => c.courseId.toString() === courseId);
        if (alreadyEnrolled) {
            return res.status(400).json({ success: false, message: "Already enrolled in this course" });
        }

        enrollment.enrolledCourses.push({ courseId, courseName, amount, paymentMethod });
        enrollment.updatedAt = new Date();
        await enrollment.save();

        res.status(200).json({ success: true, message: "Course added to enrollment", data: enrollment });
    } catch (error) {
        console.error("Error adding course to enrollment:", error);
        res.status(500).json({ success: false, message: "Failed to update enrollment" });
    }
});

// List all enrollments (instructor only) — for discount management
router.get("/enrollment/all", auth, async (req, res) => {
    try {
        if (req.user.accountType !== "Instructor") {
            return res.status(403).json({ success: false, message: "Only instructors can view all enrollments" });
        }
        const enrollments = await Enrollment.find({})
            .select("regNumber firstName lastName email discountPercentage discountBreakdown priorAttempts attemptsCount ssbAttempted ssbResult isExDefence isMartyrChild createdAt")
            .sort({ createdAt: -1 })
            .lean();
        res.status(200).json({ success: true, data: enrollments });
    } catch (error) {
        console.error("Error fetching enrollments:", error);
        res.status(500).json({ success: false, message: "Failed to fetch enrollments" });
    }
});

// Update discount for a specific enrollment (instructor only)
router.put("/enrollment/update-discount", auth, async (req, res) => {
    try {
        if (req.user.accountType !== "Instructor") {
            return res.status(403).json({ success: false, message: "Only instructors can update discounts" });
        }
        const { enrollmentId, discountPercentage, discountBreakdown } = req.body;
        if (!enrollmentId) {
            return res.status(400).json({ success: false, message: "Enrollment ID is required" });
        }
        const enrollment = await Enrollment.findByIdAndUpdate(
            enrollmentId,
            { discountPercentage: discountPercentage || 0, discountBreakdown: discountBreakdown || [], updatedAt: new Date() },
            { new: true }
        );
        if (!enrollment) {
            return res.status(404).json({ success: false, message: "Enrollment not found" });
        }
        res.status(200).json({ success: true, message: "Discount updated", data: enrollment });
    } catch (error) {
        console.error("Error updating discount:", error);
        res.status(500).json({ success: false, message: "Failed to update discount" });
    }
});

// Instructor Purchase — buy course for student at custom price with offline payment
router.post("/instructor-purchase", auth, async (req, res) => {
    try {
        if (req.user.accountType !== "Instructor") {
            return res.status(403).json({ success: false, message: "Only instructors can use this" });
        }

        const { courseId, studentEmail, amount, paymentMethod } = req.body;

        if (!courseId || !amount) {
            return res.status(400).json({ success: false, message: "Course ID and amount are required" });
        }

        const Course = require('../models/course');
        const course = await Course.findById(courseId);
        if (!course) {
            return res.status(404).json({ success: false, message: "Course not found" });
        }

        // Find student by email if provided, otherwise use instructor's account
        let studentId = req.user.id;
        if (studentEmail) {
            const student = await User.findOne({ email: studentEmail });
            if (student) {
                studentId = student._id;
            }
        }

        // Add student to course enrollment
        if (!course.studentsEnrolled.includes(studentId)) {
            course.studentsEnrolled.push(studentId);
            await course.save();
        }

        // Add course to student's enrolled courses
        const student = await User.findById(studentId);
        if (!student.courses.includes(courseId)) {
            student.courses.push(courseId);
            await student.save();
        }

        // Update enrollment record if exists
        const enrollment = await Enrollment.findOne({ student: studentId });
        if (enrollment) {
            const alreadyEnrolled = enrollment.enrolledCourses.find(c => c.courseId.toString() === courseId);
            if (!alreadyEnrolled) {
                enrollment.enrolledCourses.push({
                    courseId,
                    courseName: course.courseName,
                    amount: Number(amount),
                    paymentMethod: paymentMethod || 'offline_cash',
                });
                enrollment.updatedAt = new Date();
                await enrollment.save();
            }
        }

        res.status(200).json({
            success: true,
            message: `Course purchased successfully for ₹${amount}`,
            data: { courseId, studentId, amount, paymentMethod }
        });
    } catch (error) {
        console.error("Error in instructor purchase:", error);
        res.status(500).json({ success: false, message: "Failed to complete purchase" });
    }
});

// Send OTP for instructor verification (for Buy as Instructor flow)
router.post("/send-instructor-otp", async (req, res) => {
    try {
        const { email } = req.body;
        if (!email) return res.status(400).json({ success: false, message: "Email is required" });

        const user = await User.findOne({ email, accountType: "Instructor" });
        if (!user) return res.status(404).json({ success: false, message: "No instructor found with this email" });

        const otp = Math.floor(100000 + Math.random() * 900000).toString();
        await OTP.create({ email, otp });
        await mailSender(email, 'Instructor Verification OTP', `<h2>Your OTP is: <strong>${otp}</strong></h2><p>Valid for 10 minutes.</p>`);

        res.status(200).json({ success: true, message: "OTP sent successfully" });
    } catch (error) {
        console.error("Error sending instructor OTP:", error);
        res.status(500).json({ success: false, message: "Failed to send OTP" });
    }
});

// Verify instructor OTP
router.post("/verify-instructor-otp", async (req, res) => {
    try {
        const { email, otp } = req.body;
        if (!email || !otp) return res.status(400).json({ success: false, message: "Email and OTP required" });

        const recentOtp = await OTP.findOne({ email }).sort({ createdAt: -1 }).limit(1);
        if (!recentOtp || recentOtp.otp !== otp) {
            return res.status(400).json({ success: false, message: "Invalid or expired OTP" });
        }

        // Delete used OTP
        await OTP.deleteMany({ email });

        res.status(200).json({ success: true, message: "OTP verified successfully" });
    } catch (error) {
        console.error("Error verifying instructor OTP:", error);
        res.status(500).json({ success: false, message: "Failed to verify OTP" });
    }
});

// ********************************************************************************************************
//                                     Attendance Routes (Instructor only)
// ********************************************************************************************************
const Attendance = require('../models/attendance');
const Course = require('../models/course');
const { isInstructor } = require('../middleware/auth');

// GET /attendance/:courseId - Get attendance for a course on a date
router.get("/attendance/:courseId", auth, isInstructor, async (req, res) => {
    try {
        const { courseId } = req.params;
        const dateParam = req.query.date;

        // Parse date - default to today
        let targetDate;
        if (dateParam) {
            targetDate = new Date(dateParam);
        } else {
            targetDate = new Date();
        }
        // Normalize to start of day (UTC)
        targetDate.setHours(0, 0, 0, 0);

        // Find or create attendance record
        let attendance = await Attendance.findOne({ course: courseId, date: targetDate })
            .populate('records.student', 'firstName lastName email image')
            .populate('markedBy', 'firstName lastName');

        if (!attendance) {
            // Get all enrolled students for this course to create empty template
            const course = await Course.findById(courseId);
            if (!course) {
                return res.status(404).json({ success: false, message: "Course not found" });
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
        console.error("Error fetching attendance:", error);
        res.status(500).json({ success: false, message: "Failed to fetch attendance" });
    }
});

// POST /attendance/mark - Mark attendance
router.post("/attendance/mark", auth, isInstructor, async (req, res) => {
    try {
        const { courseId, date, records } = req.body;

        if (!courseId || !records) {
            return res.status(400).json({ success: false, message: "Course ID and records are required" });
        }

        // Parse date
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

        res.status(200).json({ success: true, data: attendance, message: "Attendance marked successfully" });
    } catch (error) {
        console.error("Error marking attendance:", error);
        res.status(500).json({ success: false, message: "Failed to mark attendance" });
    }
});

// GET /attendance/students - Get students eligible for attendance (offline/hybrid courses, enrolled by instructor)
router.get("/attendance/students", auth, isInstructor, async (req, res) => {
    try {
        // Find all enrollments where enrolledBy exists (fully registered by instructor)
        const enrollments = await Enrollment.find({ enrolledBy: { $exists: true, $ne: null } })
            .populate('student', 'firstName lastName email image')
            .populate({
                path: 'enrolledCourses.courseId',
                match: { courseType: { $in: ['offline', 'hybrid'] } },
                select: 'courseName courseType'
            })
            .lean();

        // Filter to only those who have at least one offline/hybrid course
        const eligibleStudents = enrollments.filter(enrollment =>
            enrollment.enrolledCourses.some(c => c.courseId !== null)
        );

        res.status(200).json({ success: true, data: eligibleStudents });
    } catch (error) {
        console.error("Error fetching eligible students:", error);
        res.status(500).json({ success: false, message: "Failed to fetch eligible students" });
    }
});

// GET /manage-students - Get ALL students from User model with their profile + enrollment data
router.get("/manage-students", auth, isInstructor, async (req, res) => {
    try {
        // Get all students from User model
        const students = await User.find({ accountType: "Student" })
            .populate("additionalDetails")
            .populate("courses")
            .select("-password -resetPasswordExpires -resetPasswordToken -otp")
            .sort({ createdAt: -1 })
            .lean();

        // Enrich each student with enrollment data if they have one
        const enriched = await Promise.all(students.map(async (student) => {
            const enrollment = await Enrollment.findOne({ student: student._id })
                .populate("enrolledCourses.courseId", "courseName courseType price thumbnail")
                .populate("enrolledBy", "firstName lastName email")
                .lean();

            return {
                ...student,
                enrollment: enrollment || null,
                isRegistered: !!enrollment && !!enrollment.enrolledBy,
                regNumber: enrollment?.regNumber || null,
                discountPercentage: enrollment?.discountPercentage || 0,
                discountBreakdown: enrollment?.discountBreakdown || [],
                enrolledCourses: enrollment?.enrolledCourses || [],
                // Personal details from enrollment
                dob: enrollment?.dob || student.additionalDetails?.dateOfBirth || null,
                gender: enrollment?.gender || student.additionalDetails?.gender || null,
                bloodGroup: enrollment?.bloodGroup || null,
                nationality: enrollment?.nationality || null,
                category: enrollment?.category || null,
                phone: enrollment?.phone || student.additionalDetails?.contactNumber || null,
                address: enrollment?.address || null,
                city: enrollment?.city || null,
                state: enrollment?.state || null,
                pincode: enrollment?.pincode || null,
                // Father / Guardian
                fatherStatus: enrollment?.fatherStatus || null,
                fatherOccupation: enrollment?.fatherOccupation || null,
                fatherServedDefense: enrollment?.fatherServedDefense || "no",
                fatherServiceType: enrollment?.fatherServiceType || null,
                fatherIsMartyr: enrollment?.fatherIsMartyr || "no",
                // Mother
                motherName: enrollment?.motherName || null,
                motherOccupation: enrollment?.motherOccupation || null,
                motherPhone: enrollment?.motherPhone || null,
                // Education
                lastSchool: enrollment?.lastSchool || null,
                lastClass: enrollment?.lastClass || null,
                percentage: enrollment?.percentage || null,
                // Defense
                priorAttempts: enrollment?.priorAttempts || null,
                attemptsCount: enrollment?.attemptsCount || null,
                lastAttemptYear: enrollment?.lastAttemptYear || null,
                ssbAttempted: enrollment?.ssbAttempted || "no",
                ssbResult: enrollment?.ssbResult || null,
                ssbCenter: enrollment?.ssbCenter || null,
                nccCertificate: enrollment?.nccCertificate || "none",
                sportsAchievement: enrollment?.sportsAchievement || "none",
                isExDefence: enrollment?.isExDefence || "no",
                isMartyrChild: enrollment?.isMartyrChild || "no",
                firstGenerationLearner: enrollment?.firstGenerationLearner || "no",
                anyMedicalCondition: enrollment?.anyMedicalCondition || null,
                emergencyContact: enrollment?.emergencyContact || null,
                emergencyRelation: enrollment?.emergencyRelation || null,
            };
        }));

        res.status(200).json({ success: true, data: enriched });
    } catch (error) {
        console.error("Error fetching manage-students data:", error);
        res.status(500).json({ success: false, message: "Failed to fetch students data" });
    }
});

module.exports = router
