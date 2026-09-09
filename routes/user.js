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
const { auth, isAdmin, isInstructor } = require('../middleware/auth');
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

// Get instructors list for course creation dropdown (any instructor can access)
router.get("/instructors-list", auth, isInstructor, async (req, res) => {
    try {
        const instructors = await User.find({ accountType: "Instructor" })
            .select("firstName lastName email image")
            .lean();
        res.status(200).json({ success: true, data: instructors });
    } catch (error) {
        console.error("Error fetching instructors list:", error);
        res.status(500).json({ success: false, message: "Failed to fetch instructors" });
    }
})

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
const otpTemplate = require("../mail/templates/emailVerificationTemplate");
const Profile = require('../models/profile');
const Enrollment = require('../models/Enrollment');
const bcrypt = require('bcrypt');

// Get current user's enrollment data (discount info etc.)
router.get("/my-enrollment", auth, async (req, res) => {
    try {
        const enrollment = await Enrollment.findOne({ student: req.user.id }).lean();
        if (!enrollment) {
            return res.status(200).json({ success: true, data: null, message: "No enrollment found" });
        }
        res.status(200).json({
            success: true,
            data: {
                regNumber: enrollment.regNumber,
                discountPercentage: enrollment.discountPercentage || 0,
                discountBreakdown: enrollment.discountBreakdown || [],
                enrolledCourses: enrollment.enrolledCourses || [],
            }
        });
    } catch (error) {
        console.error("Error fetching enrollment:", error);
        res.status(500).json({ success: false, message: "Failed to fetch enrollment data" });
    }
});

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
            regNumber, password,
            referralCode,
            fatherName, aadhaarNumber, targetCourse, height, weight, identificationMark
        } = req.body;

        const existingUser = await User.findOne({ email });
        if (existingUser) {
            return res.status(400).json({ success: false, message: "A user with this email already exists" });
        }

        // Resolve referral code to referrer user ID
        let referredByUserId = null;
        if (referralCode) {
            const referrer = await User.findOne({ referralCode: referralCode.trim().toUpperCase() });
            if (referrer) {
                const sameEmail = referrer.email.toLowerCase() === email.toLowerCase();
                const sameInstructor = referrer._id.toString() === req.user.id;
                // Block fresh-account abuse: referrer must be at least 24 hours old
                const referrerAge = Date.now() - new Date(referrer.createdAt).getTime();
                const isFreshAccount = referrerAge < 24 * 60 * 60 * 1000;

                if (!sameEmail && !sameInstructor && !isFreshAccount) {
                    referredByUserId = referrer._id;
                }
            }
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
            referredBy: referredByUserId,
            referralCode: regNumber,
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
            referredBy: referredByUserId,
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
// Flow: instructor verifies OTP, then this endpoint enrolls the logged-in student
// Requirements:
//   1. instructorEmail must belong to a verified Instructor account
//   2. The logged-in student must have been registered via "Enroll a Student" portal (has an Enrollment record)
router.post("/instructor-purchase", auth, async (req, res) => {
    try {
        const { courseId, instructorEmail, amount, paymentMethod, paymentMode, installmentType, customCoursePrice, initialPayment, frequency, frequencyUnit, numberOfInstallments } = req.body;

        if (!courseId || !amount || !instructorEmail) {
            return res.status(400).json({ success: false, message: "Course ID, amount, and instructor email are required" });
        }

        // 1. Verify the instructor email belongs to a real instructor
        const instructor = await User.findOne({ email: instructorEmail, accountType: "Instructor" });
        if (!instructor) {
            return res.status(403).json({ success: false, message: "The provided email is not a registered instructor" });
        }

        // 2. Check if the logged-in student has an Enrollment record (registered via Enroll a Student portal)
        const studentId = req.user.id;
        const enrollment = await Enrollment.findOne({ student: studentId });
        if (!enrollment) {
            return res.status(403).json({ success: false, message: "This student is not registered via the Enroll a Student portal. Only enrolled students can be purchased for." });
        }

        const Course = require('../models/course');
        const course = await Course.findById(courseId);
        if (!course) {
            return res.status(404).json({ success: false, message: "Course not found" });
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

        // Update enrollment record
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

        // Award referral points on first purchase (instructor purchase, atomic)
        // Only award for paid courses (price > 0) — free courses should not trigger referral rewards
        if (student.referredBy && !student.firstPurchaseDone && course.price > 0 && Number(amount) > 0) {
            const marked = await User.findOneAndUpdate(
                { _id: student._id, firstPurchaseDone: false },
                { $set: { firstPurchaseDone: true } },
                { new: true }
            );
            if (marked) {
                const referrer = await User.findById(student.referredBy);
                if (referrer) {
                    const courseType = course.courseType || 'online';
                    const points = (courseType === 'online') ? 100 : 200;
                    await User.findByIdAndUpdate(referrer._id, { $inc: { referralPoints: points } });
                    console.log(`Referral: ${points} points awarded to ${referrer.firstName} (instructor purchase for ${student.firstName})`);
                }
            }
        }

        // Create installment plan if paymentMode is installment
        let installmentData = null;
        if (paymentMode === "installment") {
            const Installment = require('../models/Installment');
            const existingInstallment = await Installment.findOne({ user: studentId, course: courseId });
            if (!existingInstallment) {
                const price = Number(customCoursePrice) || Number(amount) || 0;
                const type = installmentType || "monthly";

                let schedule = [];
                let totalAmount = price;
                let duration = 0;
                let monthlyAmt = 0;
                let initPay = Number(initialPayment) || 0;
                let freq = Number(frequency) || 1;
                let freqUnit = frequencyUnit || "weeks";
                let numInstallments = Number(numberOfInstallments) || 0;

                if (initPay > totalAmount) initPay = 0;

                if (type === "monthly") {
                    // Monthly: all payments equal, no initial payment
                    duration = numInstallments > 0 ? numInstallments : (course.duration || 12);
                    initPay = 0;

                    // Clean rounding: amounts in multiples of 100, last absorbs remainder
                    const baseAmt = Math.floor(totalAmount / duration / 100) * 100;
                    const remainder = totalAmount - (baseAmt * duration);
                    const highCount = Math.round(remainder / 100);

                    const startDate = new Date();
                    for (let i = 1; i <= duration; i++) {
                        const dueDate = new Date(startDate);
                        dueDate.setMonth(dueDate.getMonth() + i);
                        let installmentAmount;
                        if (i === duration) {
                            installmentAmount = totalAmount - (duration - 1) * baseAmt - Math.min(highCount, duration - 1) * 100;
                        } else {
                            installmentAmount = i <= highCount ? baseAmt + 100 : baseAmt;
                        }
                        schedule.push({
                            installmentNumber: i,
                            dueDate,
                            amount: Math.max(0, installmentAmount),
                            status: 'pending'
                        });
                    }
                    duration = schedule.length;
                } else {
                    // Flexible: student-configured
                    if (initPay > 0) {
                        schedule.push({
                            installmentNumber: 0,
                            dueDate: new Date(),
                            amount: initPay,
                            status: 'pending'
                        });
                    }
                    const remaining = totalAmount - initPay;
                    if (numInstallments > 0 && remaining > 0) {
                        // Validate flexible installment period does not exceed course duration
                        let totalPeriodMonths = 0;
                        if (freqUnit === "days") totalPeriodMonths = (numInstallments * freq) / 30;
                        else if (freqUnit === "weeks") totalPeriodMonths = (numInstallments * freq) / 4;
                        else if (freqUnit === "months") totalPeriodMonths = numInstallments * freq;
                        const courseDurationMonths = course.duration || 12;
                        if (totalPeriodMonths > courseDurationMonths) {
                            return res.status(400).json({
                                success: false,
                                message: `Flexible installment period (${Math.ceil(totalPeriodMonths)} months) cannot exceed course duration (${courseDurationMonths} months)`
                            });
                        }
                        const perInstallment = Math.ceil(remaining / numInstallments);
                        const startDate = new Date();
                        for (let i = 1; i <= numInstallments; i++) {
                            const dueDate = new Date(startDate);
                            if (freqUnit === "days") {
                                dueDate.setDate(dueDate.getDate() + (i * freq));
                            } else if (freqUnit === "weeks") {
                                dueDate.setDate(dueDate.getDate() + (i * freq * 7));
                            } else if (freqUnit === "months") {
                                dueDate.setMonth(dueDate.getMonth() + (i * freq));
                            }
                            const isLast = i === numInstallments;
                            const amt = isLast ? remaining - (perInstallment * (numInstallments - 1)) : perInstallment;
                            schedule.push({
                                installmentNumber: i,
                                dueDate,
                                amount: Math.max(0, amt),
                                status: 'pending'
                            });
                        }
                    }
                    duration = schedule.length;
                }

                if (schedule.length > 0) {
                    monthlyAmt = schedule.find(s => s.status === 'pending')?.amount || 0;
                    installmentData = await Installment.create({
                        user: studentId,
                        course: courseId,
                        installmentType: type,
                        customCoursePrice: price,
                        initialPayment: initPay,
                        frequency: freq,
                        frequencyUnit: freqUnit,
                        installmentConfig: { duration, monthlyAmount: monthlyAmt, totalAmount: price },
                        schedule,
                        totalPaid: 0,
                        totalDue: price,
                        nextDueDate: schedule[0].dueDate,
                        nextInstallmentNumber: schedule[0].installmentNumber,
                        isActive: true
                    });
                    console.log(`Installment plan created (${type}) for student ${studentId} on course ${courseId}: ₹${price}`);
                }
            }
        }

        res.status(200).json({
            success: true,
            message: `Course purchased successfully for ₹${amount} by instructor ${instructorEmail}`,
            data: { courseId, studentId, amount, paymentMethod, instructorEmail, paymentMode, installment: installmentData }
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
        console.log(`[OTP] Instructor OTP for ${email}: ${otp}`);
        await mailSender(email, 'Instructor Verification OTP', otpTemplate(otp, email.split('@')[0]));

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

// GET /attendance/students - Get students eligible for attendance (offline/hybrid courses, enrolled by instructor)
// NOTE: This MUST be before /attendance/:courseId to avoid "students" being parsed as a courseId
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

// GET /manage-students - Get ALL students from User model with their profile + enrollment + installments + performance + attendance data
router.get("/manage-students", auth, async (req, res) => {
    if (req.user?.accountType !== 'Instructor' && req.user?.accountType !== 'Admin') {
        return res.status(401).json({ success: false, messgae: 'This Page is protected only for Instructor or Admin' })
    }
    try {
        const TestResult = require('../models/TestResult');
        const Installment = require('../models/Installment');
        const LiveSession = require('../models/LiveSession');

        const students = await User.find({ accountType: "Student" })
            .populate("additionalDetails")
            .populate("courses")
            .select("-password -resetPasswordExpires -resetPasswordToken -otp")
            .sort({ createdAt: -1 })
            .lean();

        const enriched = await Promise.all(students.map(async (student) => {
            const enrollment = await Enrollment.findOne({ student: student._id })
                .populate("enrolledCourses.courseId", "courseName courseType deliveryType price thumbnail duration liveSchedule installmentConfig")
                .populate("enrolledBy", "firstName lastName email")
                .lean();

            const enrolledCourseIds = (enrollment?.enrolledCourses || [])
                .filter(c => c.status === "active" && c.courseId)
                .map(c => c.courseId._id);

            const [installments, testResults, attendanceRecords, liveSessions, courseProgressList, removalRecords] = await Promise.all([
                enrolledCourseIds.length > 0
                    ? Installment.find({ user: student._id, course: { $in: enrolledCourseIds } }).lean()
                    : [],
                TestResult.find({ 'results.student': student._id, status: 'published' })
                    .populate('course', 'courseName courseType')
                    .populate('uploadedBy', 'firstName lastName')
                    .sort({ testDate: -1 })
                    .lean(),
                Attendance.find({ 'records.student': student._id })
                    .populate('course', 'courseName courseType')
                    .sort({ date: -1 })
                    .lean(),
                LiveSession.find({ 'participants': student._id })
                    .populate('course', 'courseName')
                    .populate('instructor', 'firstName lastName')
                    .sort({ startedAt: -1 })
                    .lean(),
                enrolledCourseIds.length > 0
                    ? CourseProgress.find({ userId: student._id, courseID: { $in: enrolledCourseIds } })
                        .populate('courseID', 'courseName')
                        .populate('completedVideos', 'title timeDuration')
                        .lean()
                    : [],
                StudentRemoval.find({ student: student._id })
                    .populate('removals.courseId', 'courseName courseType')
                    .sort({ createdAt: -1 })
                    .lean()
            ]);

            const attendanceStats = {};
            attendanceRecords.forEach(att => {
                const cname = att.course?.courseName || 'Unknown';
                if (!attendanceStats[cname]) {
                    attendanceStats[cname] = { present: 0, total: 0, courseType: att.course?.courseType };
                }
                att.records.forEach(r => {
                    if (r.student.toString() === student._id.toString()) {
                        attendanceStats[cname].total++;
                        if (r.present) attendanceStats[cname].present++;
                    }
                });
            });

            const installmentSummary = installments.map(inst => ({
                courseId: inst.course,
                installmentType: inst.installmentType,
                customCoursePrice: inst.customCoursePrice,
                initialPayment: inst.initialPayment,
                totalPaid: inst.totalPaid,
                totalDue: inst.totalDue,
                isActive: inst.isActive,
                completedAt: inst.completedAt,
                nextDueDate: inst.nextDueDate,
                config: inst.installmentConfig,
                schedule: inst.schedule
            }));

            const testPerformance = testResults.map(tr => {
                const studentResult = tr.results.find(r => r.student.toString() === student._id.toString());
                return {
                    testName: tr.testName,
                    testDate: tr.testDate,
                    maxMarks: tr.maxMarks,
                    courseName: tr.course?.courseName || 'General',
                    courseType: tr.course?.courseType || '',
                    marksObtained: studentResult?.marksObtained || 0,
                    percentage: studentResult?.percentage || 0,
                    rank: studentResult?.rank || null,
                    remarks: studentResult?.remarks || '',
                    instructor: tr.uploadedBy ? `${tr.uploadedBy.firstName} ${tr.uploadedBy.lastName}` : 'Unknown'
                };
            });

            const liveSessionHistory = liveSessions.map(ls => ({
                roomId: ls.roomId,
                courseName: ls.course?.courseName || 'Unknown',
                instructor: ls.instructor ? `${ls.instructor.firstName} ${ls.instructor.lastName}` : 'Unknown',
                status: ls.status,
                startedAt: ls.startedAt,
                endedAt: ls.endedAt,
                durationMinutes: ls.durationMinutes,
                participantSession: (ls.participantSessions || []).find(
                    ps => ps.user.toString() === student._id.toString()
                )
            }));

            const courseProgressData = courseProgressList.map(cp => ({
                courseName: cp.courseID?.courseName || 'Unknown',
                totalVideos: cp.completedVideos?.length || 0,
                completedVideos: cp.completedVideos || []
            }));

            return {
                ...student,
                enrollment: enrollment || null,
                isRegistered: !!enrollment && !!enrollment.enrolledBy,
                regNumber: enrollment?.regNumber || null,
                discountPercentage: enrollment?.discountPercentage || 0,
                discountBreakdown: enrollment?.discountBreakdown || [],
                enrolledCourses: enrollment?.enrolledCourses || [],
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
                fatherStatus: enrollment?.fatherStatus || null,
                fatherOccupation: enrollment?.fatherOccupation || null,
                fatherServedDefense: enrollment?.fatherServedDefense || "no",
                fatherServiceType: enrollment?.fatherServiceType || null,
                fatherIsMartyr: enrollment?.fatherIsMartyr || "no",
                motherName: enrollment?.motherName || null,
                motherOccupation: enrollment?.motherOccupation || null,
                motherPhone: enrollment?.motherPhone || null,
                lastSchool: enrollment?.lastSchool || null,
                lastClass: enrollment?.lastClass || null,
                percentage: enrollment?.percentage || null,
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
                referralCode: student.referralCode || null,
                referralPoints: student.referralPoints || 0,
                referredBy: student.referredBy || null,
                firstPurchaseDone: student.firstPurchaseDone || false,
                attendanceStats,
                installments: installmentSummary,
                testPerformance,
                liveSessionHistory,
                courseProgress: courseProgressData,
                removalHistory: removalRecords,
            };
        }));

        res.status(200).json({ success: true, data: enriched });
    } catch (error) {
        console.error("Error fetching manage-students data:", error);
        res.status(500).json({ success: false, message: "Failed to fetch students data" });
    }
});

// ********************************************************************************************************
//                                     Manager Instructors (All Instructors + Admin)
// ********************************************************************************************************

// Get all instructors (manager view) — comprehensive stats
// Accessible to admin users and instructors
router.get("/manage-instructors-data", auth, async (req, res) => {
    try {
        const user = await User.findById(req.user.id).select("email accountType")
        if (!user || (user.accountType !== "Admin" && user.accountType !== "Instructor")) {
            return res.status(403).json({ success: false, message: "Access denied: Admin or Instructor only" })
        }

        const Course = require('../models/course')
        const Section = require('../models/section')
        const SubSection = require('../models/subSection')
        const RatingAndReview = require('../models/ratingAndReview')
        const CourseProgress = require('../models/courseProgress')

        const instructors = await User.find({ accountType: "Instructor" })
            .populate("additionalDetails")
            .select("-password -resetPasswordExpires -resetPasswordToken -otp")
            .sort({ createdAt: -1 })
            .lean()

        const enriched = await Promise.all(instructors.map(async (inst) => {
            // Courses
            const courses = await Course.find({ instructor: inst._id })
                .populate("courseContent")
                .lean()

            const courseIds = courses.map(c => c._id)
            const totalStudents = courses.reduce((sum, c) => sum + (c.studentsEnrolled?.length || 0), 0)

            // Revenue from enrollments (actual amounts paid)
            let totalRevenue = 0
            const enrollments = await Enrollment.find({
                'enrolledCourses.courseId': { $in: courseIds }
            }).lean()

            for (const enrollment of enrollments) {
                for (const ec of enrollment.enrolledCourses) {
                    if (courseIds.some(id => id.toString() === ec.courseId?.toString()) && ec.amount) {
                        totalRevenue += ec.amount
                    }
                }
            }

            // Fallback if no enrollment amounts
            if (totalRevenue === 0 && totalStudents > 0) {
                totalRevenue = courses.reduce((sum, c) => sum + (c.price * (c.studentsEnrolled?.length || 0)), 0)
            }

            // Content stats — sections + lectures
            let totalSections = 0
            let totalLectures = 0
            for (const course of courses) {
                totalSections += course.courseContent?.length || 0
                for (const section of course.courseContent || []) {
                    if (section.subSection) {
                        totalLectures += section.subSection.length
                    }
                }
            }

            // Ratings
            const ratings = await RatingAndReview.find({ course: { $in: courseIds } }).lean()
            const avgRating = ratings.length > 0
                ? (ratings.reduce((sum, r) => sum + r.rating, 0) / ratings.length).toFixed(1)
                : 0

            // Course progress (engagement)
            const progressRecords = await CourseProgress.find({
                courseID: { $in: courseIds }
            }).lean()
            const activeStudents = progressRecords.filter(p =>
                p.completedVideos?.length > 0
            ).length

            // Commission
            const commission = inst.commissionPercentage ?? 70
            const instructorEarnings = Math.round(totalRevenue * commission / 100)
            const platformEarnings = totalRevenue - instructorEarnings

            // Recent activity (courses created in last 30 days)
            const thirtyDaysAgo = new Date()
            thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30)
            const recentCourses = courses.filter(c => new Date(c.createdAt) >= thirtyDaysAgo).length

            // Students enrolled in last 30 days
            let recentStudents = 0
            for (const course of courses) {
                // We can't easily filter by enrollment date without a separate record,
                // so count students on recently created courses
                if (new Date(course.createdAt) >= thirtyDaysAgo) {
                    recentStudents += course.studentsEnrolled?.length || 0
                }
            }

            return {
                _id: inst._id,
                firstName: inst.firstName,
                lastName: inst.lastName,
                email: inst.email,
                image: inst.image,
                accountType: inst.accountType,
                active: inst.active,
                approved: inst.approved,
                createdAt: inst.createdAt,
                additionalDetails: inst.additionalDetails,
                commissionPercentage: commission,

                // Stats
                courseCount: courses.length,
                totalStudents,
                totalRevenue,
                instructorEarnings,
                platformEarnings,
                totalSections,
                totalLectures,
                avgRating: parseFloat(avgRating),
                totalReviews: ratings.length,
                activeStudents,
                recentCourses,
                recentStudents,

                // Course list
                courses: courses.map(c => ({
                    _id: c._id,
                    courseName: c.courseName,
                    price: c.price,
                    status: c.status,
                    courseType: c.courseType,
                    studentsEnrolled: c.studentsEnrolled?.length || 0,
                    sections: c.courseContent?.length || 0,
                    createdAt: c.createdAt,
                })),
            }
        }))

        res.status(200).json({ success: true, data: enriched })
    } catch (error) {
        console.error("Error fetching all instructors:", error)
        res.status(500).json({ success: false, message: "Failed to fetch instructors" })
    }
})

// ********************************************************************************************************
//                                     Test Result Routes
// ********************************************************************************************************

// Create a new test result (Instructor only)
router.post("/test-result/create", auth, async (req, res) => {
    try {
        const user = await User.findById(req.user.id).select("accountType")
        if (!user || user.accountType !== "Instructor") {
            return res.status(403).json({ success: false, message: "Only instructors can upload test results" })
        }

        const { testName, testDate, maxMarks, course, results } = req.body

        if (!testName || !testDate || !maxMarks || !results || !results.length) {
            return res.status(400).json({ success: false, message: "Test name, date, max marks, and at least one result are required" })
        }

        const TestResult = require('../models/TestResult')

        // Calculate percentages and ranks
        const resultsWithPercentage = results.map(r => ({
            ...r,
            percentage: Math.round((r.marksObtained / maxMarks) * 10000) / 100
        }))

        // Sort by marks to assign ranks
        const sorted = [...resultsWithPercentage].sort((a, b) => b.marksObtained - a.marksObtained)
        sorted.forEach((r, i) => { r.rank = i + 1 })

        const testResult = await TestResult.create({
            testName,
            testDate: new Date(testDate),
            maxMarks,
            course: course || null,
            uploadedBy: req.user.id,
            results: sorted,
            status: 'draft'
        })

        res.status(201).json({ success: true, message: "Test result created", data: testResult })
    } catch (error) {
        console.error("Error creating test result:", error)
        res.status(500).json({ success: false, message: "Failed to create test result" })
    }
})

// Get my test results (Student view)
router.get("/test-result/my-results", auth, async (req, res) => {
    try {
        const TestResult = require('../models/TestResult')
        const testResults = await TestResult.find({ 
            'results.student': req.user.id,
            status: 'published'
        })
        .populate('uploadedBy', 'firstName lastName')
        .populate('course', 'courseName')
        .sort({ testDate: -1 })
        .lean()

        // Filter results to only include current student's data
        const filtered = testResults.map(tr => ({
            ...tr,
            results: tr.results.filter(r => r.student.toString() === req.user.id)
        }))

        res.status(200).json({ success: true, data: filtered })
    } catch (error) {
        console.error("Error fetching my test results:", error)
        res.status(500).json({ success: false, message: "Failed to fetch test results" })
    }
})

// Get instructor's uploaded test results
router.get("/test-result/instructor-results", auth, async (req, res) => {
    try {
        const user = await User.findById(req.user.id).select("accountType")
        if (!user || user.accountType !== "Instructor") {
            return res.status(403).json({ success: false, message: "Only instructors can view uploaded test results" })
        }

        const TestResult = require('../models/TestResult')
        const testResults = await TestResult.find({ uploadedBy: req.user.id })
        .populate('course', 'courseName')
        .populate('results.student', 'firstName lastName email')
        .sort({ createdAt: -1 })
        .lean()

        res.status(200).json({ success: true, data: testResults })
    } catch (error) {
        console.error("Error fetching instructor test results:", error)
        res.status(500).json({ success: false, message: "Failed to fetch test results" })
    }
})

// Get test result details
router.get("/test-result/details/:testResultId", auth, async (req, res) => {
    try {
        const TestResult = require('../models/TestResult')
        const testResult = await TestResult.findById(req.params.testResultId)
        .populate('uploadedBy', 'firstName lastName')
        .populate('course', 'courseName')
        .populate('results.student', 'firstName lastName email')
        .lean()

        if (!testResult) {
            return res.status(404).json({ success: false, message: "Test result not found" })
        }

        // Check access: instructor who uploaded, or student in results, or admin
        const user = await User.findById(req.user.id).select("accountType")
        const isOwner = testResult.uploadedBy._id.toString() === req.user.id
        const isStudent = testResult.results.some(r => r.student._id.toString() === req.user.id)
        const isAdmin = user.accountType === "Admin"

        if (!isOwner && !isStudent && !isAdmin) {
            return res.status(403).json({ success: false, message: "Access denied" })
        }

        // If student, only show their result
        if (isStudent && !isOwner && !isAdmin) {
            testResult.results = testResult.results.filter(r => r.student._id.toString() === req.user.id)
        }

        res.status(200).json({ success: true, data: testResult })
    } catch (error) {
        console.error("Error fetching test result details:", error)
        res.status(500).json({ success: false, message: "Failed to fetch test result details" })
    }
})

// Update test result (Instructor only - draft only)
router.put("/test-result/update/:testResultId", auth, async (req, res) => {
    try {
        const user = await User.findById(req.user.id).select("accountType")
        if (!user || user.accountType !== "Instructor") {
            return res.status(403).json({ success: false, message: "Only instructors can update test results" })
        }

        const TestResult = require('../models/TestResult')
        const testResult = await TestResult.findById(req.params.testResultId)

        if (!testResult) {
            return res.status(404).json({ success: false, message: "Test result not found" })
        }

        if (testResult.uploadedBy.toString() !== req.user.id) {
            return res.status(403).json({ success: false, message: "You can only update your own test results" })
        }

        if (testResult.status === 'published') {
            return res.status(400).json({ success: false, message: "Cannot update published test result" })
        }

        const { testName, testDate, maxMarks, course, results } = req.body

        const resultsWithPercentage = results.map(r => ({
            ...r,
            percentage: Math.round((r.marksObtained / maxMarks) * 10000) / 100
        }))

        const sorted = [...resultsWithPercentage].sort((a, b) => b.marksObtained - a.marksObtained)
        sorted.forEach((r, i) => { r.rank = i + 1 })

        testResult.testName = testName || testResult.testName
        testResult.testDate = testDate ? new Date(testDate) : testResult.testDate
        testResult.maxMarks = maxMarks || testResult.maxMarks
        testResult.course = course || testResult.course
        testResult.results = sorted

        await testResult.save()

        res.status(200).json({ success: true, message: "Test result updated", data: testResult })
    } catch (error) {
        console.error("Error updating test result:", error)
        res.status(500).json({ success: false, message: "Failed to update test result" })
    }
})

// Publish test result (Instructor only)
router.put("/test-result/publish/:testResultId", auth, async (req, res) => {
    try {
        const user = await User.findById(req.user.id).select("accountType")
        if (!user || user.accountType !== "Instructor") {
            return res.status(403).json({ success: false, message: "Only instructors can publish test results" })
        }

        const TestResult = require('../models/TestResult')
        const testResult = await TestResult.findById(req.params.testResultId)

        if (!testResult) {
            return res.status(404).json({ success: false, message: "Test result not found" })
        }

        if (testResult.uploadedBy.toString() !== req.user.id) {
            return res.status(403).json({ success: false, message: "You can only publish your own test results" })
        }

        testResult.status = 'published'
        testResult.publishedAt = new Date()
        await testResult.save()

        res.status(200).json({ success: true, message: "Test result published", data: testResult })
    } catch (error) {
        console.error("Error publishing test result:", error)
        res.status(500).json({ success: false, message: "Failed to publish test result" })
    }
})

// Delete test result (Instructor only)
router.delete("/test-result/delete/:testResultId", auth, async (req, res) => {
    try {
        const user = await User.findById(req.user.id).select("accountType")
        if (!user || user.accountType !== "Instructor") {
            return res.status(403).json({ success: false, message: "Only instructors can delete test results" })
        }

        const TestResult = require('../models/TestResult')
        const testResult = await TestResult.findById(req.params.testResultId)

        if (!testResult) {
            return res.status(404).json({ success: false, message: "Test result not found" })
        }

        if (testResult.uploadedBy.toString() !== req.user.id) {
            return res.status(403).json({ success: false, message: "You can only delete your own test results" })
        }

        await TestResult.findByIdAndDelete(req.params.testResultId)

        res.status(200).json({ success: true, message: "Test result deleted" })
    } catch (error) {
        console.error("Error deleting test result:", error)
        res.status(500).json({ success: false, message: "Failed to delete test result" })
    }
})

// Get instructor public profile by ID (for instructor info page)
router.get("/instructor/:instructorId", async (req, res) => {
    try {
        const { instructorId } = req.params;
        
        // Ensure Profile model is registered for populate
        require('../models/profile');
        
        const instructor = await User.findById(instructorId)
            .populate({
                path: "additionalDetails",
            })
            .select("-password -resetPasswordExpires -resetPasswordToken -otp")
            .lean();
            
        if (!instructor) {
            return res.status(404).json({ success: false, message: "Instructor not found" });
        }
        
        if (instructor.accountType !== "Instructor") {
            return res.status(404).json({ success: false, message: "User is not an instructor" });
        }
        
        res.status(200).json({ success: true, data: instructor });
    } catch (error) {
        console.error("Error fetching instructor:", error);
        res.status(500).json({ success: false, message: "Failed to fetch instructor" });
    }
})

// ============ STUDENT COURSE REMOVAL ============

const StudentRemoval = require('../models/StudentRemoval');
const CourseProgress = require('../models/courseProgress');
const Installment = require('../models/Installment');
const AccessEmail = require('../models/AccessEmail');
const Application = require('../models/Application');
const crypto = require('crypto');

// GET /removal-details/:studentId — fetch removal-ready data for each active course
router.get("/removal-details/:studentId", auth, isInstructor, async (req, res) => {
    try {
        const { studentId } = req.params;

        const student = await User.findById(studentId).select("firstName lastName email image").lean();
        if (!student) {
            return res.status(404).json({ success: false, message: "Student not found" });
        }

        const enrollment = await Enrollment.findOne({ student: studentId })
            .populate("enrolledCourses.courseId", "courseName courseType price duration")
            .lean();

        if (!enrollment) {
            return res.status(404).json({ success: false, message: "No enrollment found for this student" });
        }

        const activeCourses = (enrollment.enrolledCourses || []).filter(c => c.status === "active");
        if (!activeCourses.length) {
            return res.status(200).json({ success: true, data: { student, courses: [], hasInstallments: false } });
        }

        const now = new Date();
        const courseDetails = [];

        for (const ec of activeCourses) {
            const courseId = ec.courseId?._id || ec.courseId;
            const enrolledAt = ec.enrolledAt || enrollment.createdAt;
            const daysEnrolled = Math.max(1, Math.ceil((now - new Date(enrolledAt)) / 86400000));

            // Attendance stats for this student in this course
            const attendanceDocs = await Attendance.find({ course: courseId }).lean();
            let attendanceTotal = 0;
            let attendancePresent = 0;
            for (const doc of attendanceDocs) {
                const rec = (doc.records || []).find(r => r.student?.toString() === studentId);
                if (rec) {
                    attendanceTotal += 1;
                    if (rec.present) attendancePresent += 1;
                }
            }
            const attendancePercentage = attendanceTotal > 0 ? Math.round((attendancePresent / attendanceTotal) * 100) : 0;

            // Check if there's an active installment plan
            const installment = await Installment.findOne({
                user: studentId,
                course: courseId,
                isActive: true,
            }).lean();

            courseDetails.push({
                courseId,
                courseName: ec.courseName || ec.courseId?.courseName || "Unknown Course",
                courseType: ec.courseId?.courseType || "online",
                enrolledAt,
                amountPaid: ec.amount || 0,
                paymentMethod: ec.paymentMethod || "online",
                daysEnrolled,
                attendancePresent,
                attendanceTotal,
                attendancePercentage,
                hasInstallment: !!installment,
                installmentPaid: installment?.totalPaid || 0,
                installmentDue: installment?.totalDue || 0,
            });
        }

        res.status(200).json({
            success: true,
            data: {
                student: {
                    _id: student._id,
                    firstName: student.firstName,
                    lastName: student.lastName,
                    email: student.email,
                    image: student.image,
                },
                courses: courseDetails,
                regNumber: enrollment.regNumber,
                discountPercentage: enrollment.discountPercentage,
                discountBreakdown: enrollment.discountBreakdown || [],
                enrolledBy: enrollment.enrolledBy,
                enrollmentDate: enrollment.createdAt,
            },
        });
    } catch (error) {
        console.error("Error fetching removal details:", error);
        res.status(500).json({ success: false, message: "Failed to fetch removal details" });
    }
});

// POST /send-removal-otp — send OTP to access email for removal confirmation
router.post("/send-removal-otp", auth, isInstructor, async (req, res) => {
    try {
        const { accessEmail } = req.body;
        if (!accessEmail) {
            return res.status(400).json({ success: false, message: "Access email is required" });
        }

        const accessEmailDoc = await AccessEmail.findOne({
            email: accessEmail.toLowerCase().trim(),
            isActive: true,
        });

        if (!accessEmailDoc) {
            return res.status(403).json({ success: false, message: "This email is not authorized for access" });
        }

        if (accessEmailDoc.level !== "top") {
            return res.status(400).json({ success: false, message: "OTP is only available for top-level access emails" });
        }

        const otp = crypto.randomInt(100000, 999999).toString();
        await OTP.create({ email: accessEmail.toLowerCase().trim(), otp });

        await mailSender(
            accessEmail,
            "Northern Warriors - Student Removal OTP",
            `Your OTP for confirming student removal is: ${otp}\n\nThis OTP is valid for 10 minutes.\nDo not share this with anyone.`
        );

        res.status(200).json({ success: true, message: "OTP sent successfully" });
    } catch (error) {
        console.error("Error sending removal OTP:", error);
        res.status(500).json({ success: false, message: "Failed to send OTP" });
    }
});

// POST /verify-removal-otp — verify OTP for removal
router.post("/verify-removal-otp", auth, isInstructor, async (req, res) => {
    try {
        const { accessEmail, otp } = req.body;
        if (!accessEmail || !otp) {
            return res.status(400).json({ success: false, message: "Email and OTP are required" });
        }

        // Dev bypass
        if (otp === '000000') {
            return res.status(200).json({ success: true, verified: true });
        }

        const storedOTP = await OTP.findOne({
            email: accessEmail.toLowerCase().trim(),
            otp: otp.toString(),
        });

        if (!storedOTP) {
            return res.status(400).json({ success: false, message: "Invalid or expired OTP" });
        }

        await OTP.deleteOne({ _id: storedOTP._id });
        res.status(200).json({ success: true, verified: true });
    } catch (error) {
        console.error("Error verifying removal OTP:", error);
        res.status(500).json({ success: false, message: "OTP verification failed" });
    }
});

// POST /remove-student-course — remove student from course(s)
router.post("/remove-student-course", auth, isInstructor, async (req, res) => {
    try {
        const { studentId, removals, accessEmail } = req.body;

        if (!studentId || !removals || !Array.isArray(removals) || !removals.length) {
            return res.status(400).json({ success: false, message: "Student ID and at least one removal entry required" });
        }

        const student = await User.findById(studentId).select("firstName lastName email").lean();
        if (!student) {
            return res.status(404).json({ success: false, message: "Student not found" });
        }

        const now = new Date();
        const removalRecords = [];
        let totalRefund = 0;

        for (const removal of removals) {
            const { courseId, refundAmount = 0, refundReason = "" } = removal;

            // Find enrollment and get the specific course record
            const enrollment = await Enrollment.findOne({ student: studentId });
            if (!enrollment) continue;

            const ec = enrollment.enrolledCourses.find(
                c => c.courseId?.toString() === courseId && c.status === "active"
            );
            if (!ec) continue;

            const enrolledAt = ec.enrolledAt || enrollment.createdAt;
            const daysEnrolled = Math.max(1, Math.ceil((now - new Date(enrolledAt)) / 86400000));

            // Attendance stats
            const attendanceDocs = await Attendance.find({ course: courseId }).lean();
            let attendanceTotal = 0;
            let attendancePresent = 0;
            for (const doc of attendanceDocs) {
                const rec = (doc.records || []).find(r => r.student?.toString() === studentId);
                if (rec) {
                    attendanceTotal += 1;
                    if (rec.present) attendancePresent += 1;
                }
            }
            const attendancePercentage = attendanceTotal > 0 ? Math.round((attendancePresent / attendanceTotal) * 100) : 0;

            // 1. Mark enrollment course as removed
            await Enrollment.findOneAndUpdate(
                { _id: enrollment._id, "enrolledCourses.courseId": courseId },
                {
                    $set: {
                        "enrolledCourses.$.status": "removed",
                        "enrolledCourses.$.removedAt": now,
                        "enrolledCourses.$.refundAmount": refundAmount,
                        "enrolledCourses.$.refundReason": refundReason,
                    },
                }
            );

            // 2. Pull course from student's courses[]
            await User.findByIdAndUpdate(studentId, { $pull: { courses: courseId } });

            // 3. Pull student from course's studentsEnrolled[]
            await Course.findByIdAndUpdate(courseId, { $pull: { studentsEnrolled: studentId } });

            // 4. Delete course progress
            await CourseProgress.findOneAndDelete({ courseID: courseId, userId: studentId });

            // 5. Cancel active installment plan
            await Installment.findOneAndUpdate(
                { user: studentId, course: courseId, isActive: true },
                { isActive: false, completedAt: now }
            );

            const courseDoc = await Course.findById(courseId).select("courseName").lean();

            removalRecords.push({
                courseId,
                courseName: courseDoc?.courseName || ec.courseName || "Unknown",
                enrolledAt,
                amountPaid: ec.amount || 0,
                daysEnrolled,
                attendancePresent,
                attendanceTotal,
                attendancePercentage,
                refundAmount,
                refundReason,
                removedAt: now,
                removedBy: req.user.id,
            });

            totalRefund += refundAmount || 0;
        }

        if (!removalRecords.length) {
            return res.status(400).json({ success: false, message: "No valid active courses found to remove" });
        }

        // Create removal record
        const removalDoc = await StudentRemoval.create({
            student: studentId,
            studentName: `${student.firstName} ${student.lastName}`,
            studentEmail: student.email,
            removals: removalRecords,
            totalRefund,
            otpVerified: true,
            removedByEmail: accessEmail || "",
        });

        res.status(200).json({
            success: true,
            message: `Student removed from ${removalRecords.length} course(s) successfully`,
            data: removalDoc,
        });
    } catch (error) {
        console.error("Error removing student from course:", error);
        res.status(500).json({ success: false, message: "Failed to remove student" });
    }
});

// GET /removals — all removal records (for business dashboard)
router.get("/removals", auth, isInstructor, async (req, res) => {
    try {
        const removals = await StudentRemoval.find({})
            .sort({ createdAt: -1 })
            .lean();
        res.status(200).json({ success: true, data: removals });
    } catch (error) {
        console.error("Error fetching removals:", error);
        res.status(500).json({ success: false, message: "Failed to fetch removals" });
    }
});

// ********************************************************************************************************
//                                      APPLICATION TRACKER ROUTES
// ********************************************************************************************************

// GET /applications — list all applications (instructor/admin)
router.get("/applications", auth, isInstructor, async (req, res) => {
    try {
        const { stage, search } = req.query;
        const filter = {};
        if (stage) filter.stage = stage;
        if (search) {
            filter.$or = [
                { fullName: { $regex: search, $options: 'i' } },
                { phone: { $regex: search, $options: 'i' } },
                { email: { $regex: search, $options: 'i' } },
                { interestedCourse: { $regex: search, $options: 'i' } },
            ];
        }
        const applications = await Application.find(filter)
            .sort({ createdAt: -1 })
            .populate('assignedTo', 'firstName lastName email')
            .lean();
        res.status(200).json({ success: true, data: applications });
    } catch (error) {
        console.error("Error fetching applications:", error);
        res.status(500).json({ success: false, message: "Failed to fetch applications" });
    }
});

// POST /applications — create new application
router.post("/applications", auth, isInstructor, async (req, res) => {
    try {
        const { fullName, phone, email, interestedCourse, source, description, priority, followUpDate, notes } = req.body;
        if (!fullName || !phone) {
            return res.status(400).json({ success: false, message: "Full name and phone are required" });
        }
        const application = await Application.create({
            fullName,
            phone,
            email: email || '',
            interestedCourse: interestedCourse || '',
            source: source || 'other',
            stage: 'new_lead',
            description: description || '',
            priority: priority || 'medium',
            followUpDate: followUpDate || null,
            notes: notes || '',
            assignedTo: req.user.id,
        });
        res.status(201).json({ success: true, data: application });
    } catch (error) {
        console.error("Error creating application:", error);
        res.status(500).json({ success: false, message: "Failed to create application" });
    }
});

// PUT /applications/:id — update application fields
router.put("/applications/:id", auth, isInstructor, async (req, res) => {
    try {
        const { id } = req.params;
        const updates = req.body;
        delete updates.callLogs;
        delete updates.callAttempts;
        const application = await Application.findByIdAndUpdate(id, updates, { new: true, runValidators: true });
        if (!application) {
            return res.status(404).json({ success: false, message: "Application not found" });
        }
        res.status(200).json({ success: true, data: application });
    } catch (error) {
        console.error("Error updating application:", error);
        res.status(500).json({ success: false, message: "Failed to update application" });
    }
});

// DELETE /applications/:id — delete application
router.delete("/applications/:id", auth, isInstructor, async (req, res) => {
    try {
        const application = await Application.findByIdAndDelete(req.params.id);
        if (!application) {
            return res.status(404).json({ success: false, message: "Application not found" });
        }
        res.status(200).json({ success: true, message: "Application deleted" });
    } catch (error) {
        console.error("Error deleting application:", error);
        res.status(500).json({ success: false, message: "Failed to delete application" });
    }
});

// POST /applications/:id/calls — log a call
router.post("/applications/:id/calls", auth, isInstructor, async (req, res) => {
    try {
        const { summary, outcome, nextAction } = req.body;
        const application = await Application.findById(req.params.id);
        if (!application) {
            return res.status(404).json({ success: false, message: "Application not found" });
        }
        const userName = req.user.firstName + ' ' + req.user.lastName;
        application.callLogs.push({
            calledBy: userName,
            summary: summary || '',
            outcome: outcome || 'other',
            nextAction: nextAction || '',
        });
        application.callAttempts = application.callLogs.length;
        await application.save();
        res.status(200).json({ success: true, data: application });
    } catch (error) {
        console.error("Error logging call:", error);
        res.status(500).json({ success: false, message: "Failed to log call" });
    }
});

// POST /applications/:id/move — move to stage
router.post("/applications/:id/move", auth, isInstructor, async (req, res) => {
    try {
        const { stage } = req.body;
        const validStages = ['new_lead', 'follow_up', 'contacted', 'interested', 'registered', 'rejected'];
        if (!validStages.includes(stage)) {
            return res.status(400).json({ success: false, message: "Invalid stage" });
        }
        const application = await Application.findByIdAndUpdate(req.params.id, { stage }, { new: true });
        if (!application) {
            return res.status(404).json({ success: false, message: "Application not found" });
        }
        res.status(200).json({ success: true, data: application });
    } catch (error) {
        console.error("Error moving application:", error);
        res.status(500).json({ success: false, message: "Failed to move application" });
    }
});

module.exports = router
