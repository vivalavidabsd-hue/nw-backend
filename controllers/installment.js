const Installment = require('../models/Installment');
const Course = require('../models/course');
const User = require('../models/user');
const Enrollment = require('../models/Enrollment');
const instance = require('../config/rajorpay');
const crypto = require('crypto');
const mailSender = require('../utils/mailSender');

// ============ CREATE INSTALLMENT PLAN ============
exports.createInstallment = async (req, res) => {
    try {
        const userId = req.user.id;
        const { courseId, installmentType, customCoursePrice, initialPayment, frequency, frequencyUnit, numberOfInstallments } = req.body;

        if (!courseId) {
            return res.status(400).json({ success: false, message: 'Course ID is required' });
        }

        const user = await User.findById(userId);
        if (!user || user.accountType !== 'Student') {
            return res.status(403).json({ success: false, message: 'Only students can create installment plans' });
        }

        const course = await Course.findById(courseId);
        if (!course) {
            return res.status(404).json({ success: false, message: 'Course not found' });
        }

        if (!course.installmentConfig || !course.installmentConfig.enabled) {
            return res.status(400).json({ success: false, message: 'This course does not support installment payments' });
        }

        const existingInstallment = await Installment.findOne({ user: userId, course: courseId });
        if (existingInstallment) {
            return res.status(400).json({ success: false, message: 'Installment plan already exists for this course', data: existingInstallment });
        }

        const enrollment = await Enrollment.findOne({ student: userId, 'enrolledCourses.courseId': courseId, enrolledBy: { $exists: true, $ne: null } });
        if (!enrollment) {
            return res.status(400).json({ success: false, message: 'Installment plans are only available for courses enrolled through an instructor' });
        }

        const price = Number(customCoursePrice) || course.price || 0;
        const type = installmentType || "monthly";
        let initPay = Number(initialPayment) || 0;
        let freq = Number(frequency) || 1;
        let freqUnit = frequencyUnit || "weeks";
        let numInstallments = Number(numberOfInstallments) || 0;

        if (initPay > price) initPay = 0;

        let schedule = [];
        let duration = 0;
        let monthlyAmt = 0;

        if (type === "monthly") {
            duration = numInstallments > 0 ? numInstallments : (course.duration || 12);
            initPay = 0;

            // Clean rounding: amounts in multiples of 100, last absorbs remainder
            const baseAmt = Math.floor(price / duration / 100) * 100;
            const remainder = price - (baseAmt * duration);
            const highCount = Math.round(remainder / 100);

            const startDate = new Date();
            for (let i = 1; i <= duration; i++) {
                const dueDate = new Date(startDate);
                dueDate.setMonth(dueDate.getMonth() + i);
                let amt;
                if (i === duration) {
                    amt = price - (duration - 1) * baseAmt - Math.min(highCount, duration - 1) * 100;
                } else {
                    amt = i <= highCount ? baseAmt + 100 : baseAmt;
                }
                schedule.push({ installmentNumber: i, dueDate, amount: Math.max(0, amt), status: 'pending' });
            }
            duration = schedule.length;
        } else {
            if (initPay > 0) {
                schedule.push({ installmentNumber: 0, dueDate: new Date(), amount: initPay, status: 'pending' });
            }
            const remaining = price - initPay;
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
                const perInst = Math.ceil(remaining / numInstallments);
                const startDate = new Date();
                for (let i = 1; i <= numInstallments; i++) {
                    const dueDate = new Date(startDate);
                    if (freqUnit === "days") dueDate.setDate(dueDate.getDate() + (i * freq));
                    else if (freqUnit === "weeks") dueDate.setDate(dueDate.getDate() + (i * freq * 7));
                    else if (freqUnit === "months") dueDate.setMonth(dueDate.getMonth() + (i * freq));
                    const isLast = i === numInstallments;
                    const amt = isLast ? remaining - (perInst * (numInstallments - 1)) : perInst;
                    schedule.push({ installmentNumber: i, dueDate, amount: Math.max(0, amt), status: 'pending' });
                }
            }
            duration = schedule.length;
        }

        if (schedule.length === 0) {
            return res.status(400).json({ success: false, message: 'Could not generate installment schedule' });
        }

        monthlyAmt = schedule.find(s => s.status === 'pending')?.amount || 0;
        const installment = await Installment.create({
            user: userId, course: courseId, installmentType: type, customCoursePrice: price,
            initialPayment: initPay, frequency: freq, frequencyUnit: freqUnit,
            installmentConfig: { duration, monthlyAmount: monthlyAmt, totalAmount: price },
            schedule, totalPaid: 0, totalDue: price,
            nextDueDate: schedule[0].dueDate, nextInstallmentNumber: schedule[0].installmentNumber, isActive: true
        });

        await Course.findByIdAndUpdate(courseId, { $addToSet: { studentsEnrolled: userId } });
        await User.findByIdAndUpdate(userId, { $addToSet: { courses: courseId } });

        res.status(201).json({ success: true, message: 'Installment plan created successfully', data: installment });
    } catch (error) {
        console.error('Error creating installment:', error);
        res.status(500).json({ success: false, message: 'Failed to create installment plan' });
    }
};

// ============ GET INSTALLMENT BY COURSE (for EnrolledCourses page) ============
exports.getInstallmentByCourse = async (req, res) => {
    try {
        const userId = req.user.id;
        const { courseId } = req.params;

        const installment = await Installment.findOne({ user: userId, course: courseId })
            .populate('course', 'courseName thumbnail price')
            .lean();

        if (!installment) {
            return res.status(404).json({ success: false, message: 'No installment plan found' });
        }

        const pending = installment.schedule.filter(s => s.status === 'pending');
        const overdue = installment.schedule.filter(s => s.status === 'overdue');
        const paid = installment.schedule.filter(s => s.status === 'paid');

        res.status(200).json({
            success: true,
            data: {
                ...installment,
                summary: {
                    totalInstallments: installment.schedule.length,
                    paid: paid.length,
                    pending: pending.length,
                    overdue: overdue.length,
                    totalPaid: installment.totalPaid,
                    totalDue: installment.totalDue,
                    nextDueDate: pending[0]?.dueDate,
                    nextInstallmentNumber: pending[0]?.installmentNumber,
                    progress: Math.round((paid.length / installment.schedule.length) * 100)
                }
            }
        });
    } catch (error) {
        console.error('Error fetching installment by course:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch installment' });
    }
};

// ============ GET INSTALLMENT SCHEDULE ============
exports.getInstallmentSchedule = async (req, res) => {
    try {
        const userId = req.user.id;
        const { courseId } = req.params;

        const installment = await Installment.findOne({ user: userId, course: courseId, isActive: true }).lean();
        if (!installment) {
            return res.status(404).json({ success: false, message: 'No active installment plan found' });
        }

        const pendingInstallments = installment.schedule.filter(s => s.status === 'pending');
        const nextInstallment = pendingInstallments[0];

        res.status(200).json({
            success: true,
            data: {
                ...installment,
                nextDueDate: nextInstallment?.dueDate,
                nextInstallmentNumber: nextInstallment?.installmentNumber,
                totalPending: pendingInstallments.reduce((sum, s) => sum + s.amount, 0),
                totalOverdue: installment.schedule.filter(s => s.status === 'overdue').reduce((sum, s) => sum + s.amount, 0)
            }
        });
    } catch (error) {
        console.error('Error fetching installment schedule:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch installment schedule' });
    }
};

// ============ GET MY INSTALLMENTS ============
exports.getMyInstallments = async (req, res) => {
    try {
        const userId = req.user.id;

        const installments = await Installment.find({ user: userId, isActive: true })
            .populate('course', 'courseName thumbnail price courseType')
            .sort({ createdAt: -1 })
            .lean();

        const installmentsWithSummary = installments.map(inst => {
            const pending = inst.schedule.filter(s => s.status === 'pending');
            const overdue = inst.schedule.filter(s => s.status === 'overdue');
            const paid = inst.schedule.filter(s => s.status === 'paid');
            return {
                ...inst,
                summary: {
                    totalInstallments: inst.schedule.length, paid: paid.length, pending: pending.length,
                    overdue: overdue.length, totalPaid: inst.totalPaid, totalDue: inst.totalDue,
                    nextDueDate: pending[0]?.dueDate, nextInstallmentNumber: pending[0]?.installmentNumber,
                    progress: Math.round((paid.length / inst.schedule.length) * 100)
                }
            };
        });

        res.status(200).json({ success: true, data: installmentsWithSummary });
    } catch (error) {
        console.error('Error fetching my installments:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch installments' });
    }
};

// ============ PAY INSTALLMENT ============
exports.payInstallment = async (req, res) => {
    try {
        const userId = req.user.id;
        const { installmentId, installmentNumber } = req.body;

        if (!installmentId || installmentNumber === undefined) {
            return res.status(400).json({ success: false, message: 'Installment ID and number are required' });
        }

        const installment = await Installment.findOne({ _id: installmentId, user: userId, isActive: true });
        if (!installment) {
            return res.status(404).json({ success: false, message: 'Installment not found' });
        }

        const installmentItem = installment.schedule.find(s => s.installmentNumber === installmentNumber);
        if (!installmentItem) {
            return res.status(404).json({ success: false, message: 'Installment not found in schedule' });
        }

        if (installmentItem.status === 'paid') {
            return res.status(400).json({ success: false, message: 'This installment is already paid' });
        }

        // For monthly type: enforce sequential payment
        if (installment.installmentType === 'monthly') {
            if (installmentItem.installmentNumber !== installment.nextInstallmentNumber) {
                return res.status(400).json({ success: false, message: `Please pay installment #${installment.nextInstallmentNumber} first` });
            }
        }
        // For flexible type: allow paying any pending/overdue installment

        const options = {
            amount: installmentItem.amount * 100,
            currency: 'INR',
            receipt: `inst_${installmentId}_${installmentNumber}`,
            notes: { installmentId: installmentId.toString(), installmentNumber: installmentNumber.toString() }
        };

        const order = await instance.instance.orders.create(options);
        installmentItem.razorpayOrderId = order.id;
        await installment.save();

        res.status(200).json({
            success: true, message: 'Order created successfully',
            data: { orderId: order.id, amount: order.amount, currency: order.currency, installmentNumber: installmentItem.installmentNumber, dueDate: installmentItem.dueDate, amount: installmentItem.amount }
        });
    } catch (error) {
        console.error('Error creating installment payment order:', error);
        res.status(500).json({ success: false, message: 'Failed to create payment order' });
    }
};

// ============ PAY ANYTIME (partial / full early payment) ============
exports.payAnytime = async (req, res) => {
    try {
        const userId = req.user.id;
        const { installmentId, amount } = req.body;

        if (!installmentId || !amount || amount <= 0) {
            return res.status(400).json({ success: false, message: 'Installment ID and valid amount are required' });
        }

        const installment = await Installment.findOne({ _id: installmentId, user: userId, isActive: true });
        if (!installment) {
            return res.status(404).json({ success: false, message: 'Installment not found' });
        }

        if (installment.totalDue <= 0) {
            return res.status(400).json({ success: false, message: 'No pending balance' });
        }

        const payAmount = Math.min(Number(amount), installment.totalDue);

        // Create a virtual "anytime" payment entry
        const anyTimeNum = -(installment.schedule.length + 1);
        const scheduleEntry = {
            installmentNumber: anyTimeNum,
            dueDate: new Date(),
            amount: payAmount,
            status: 'pending'
        };
        installment.schedule.push(scheduleEntry);

        const options = {
            amount: payAmount * 100,
            currency: 'INR',
            receipt: `inst_anytime_${installmentId}_${Date.now()}`,
            notes: { installmentId: installmentId.toString(), installmentNumber: anyTimeNum.toString(), type: 'anytime' }
        };

        const order = await instance.instance.orders.create(options);
        scheduleEntry.razorpayOrderId = order.id;
        await installment.save();

        res.status(200).json({
            success: true, message: 'Order created successfully',
            data: { orderId: order.id, amount: order.amount, currency: order.currency, installmentNumber: anyTimeNum, dueDate: scheduleEntry.dueDate, amount: payAmount, installmentId: installment._id }
        });
    } catch (error) {
        console.error('Error creating anytime payment order:', error);
        res.status(500).json({ success: false, message: 'Failed to create payment order' });
    }
};

// ============ VERIFY INSTALLMENT PAYMENT ============
exports.verifyInstallmentPayment = async (req, res) => {
    try {
        const userId = req.user.id;
        const { razorpay_order_id, razorpay_payment_id, razorpay_signature, installmentId, installmentNumber } = req.body;

        if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature || !installmentId || installmentNumber === undefined) {
            return res.status(400).json({ success: false, message: 'All payment verification fields required' });
        }

        const installment = await Installment.findOne({ _id: installmentId, user: userId, isActive: true });
        if (!installment) {
            return res.status(404).json({ success: false, message: 'Installment plan not found' });
        }

        const installmentItem = installment.schedule.find(s => s.installmentNumber === installmentNumber);
        if (!installmentItem) {
            return res.status(404).json({ success: false, message: 'Installment not found' });
        }

        if (installmentItem.razorpayOrderId !== razorpay_order_id) {
            return res.status(400).json({ success: false, message: 'Order ID mismatch' });
        }

        const body = razorpay_order_id + '|' + razorpay_payment_id;
        const expectedSignature = crypto.createHmac('sha256', process.env.RAZORPAY_SECRET).update(body.toString()).digest('hex');
        if (expectedSignature !== razorpay_signature) {
            return res.status(400).json({ success: false, message: 'Payment verification failed' });
        }

        installmentItem.status = 'paid';
        installmentItem.paidAt = new Date();
        installmentItem.razorpayPaymentId = razorpay_payment_id;

        installment.totalPaid += installmentItem.amount;
        installment.totalDue = Math.max(0, installment.totalDue - installmentItem.amount);

        const nextPending = installment.schedule.find(s => s.status === 'pending');
        if (nextPending) {
            installment.nextInstallmentNumber = nextPending.installmentNumber;
            installment.nextDueDate = nextPending.dueDate;
        } else {
            installment.nextInstallmentNumber = installment.schedule.length + 1;
            installment.nextDueDate = null;
            installment.isActive = false;
            installment.completedAt = new Date();
        }

        await installment.save();

        const allPaid = installment.schedule.filter(s => s.amount > 0).every(s => s.status === 'paid');
        if (allPaid) {
            const course = await Course.findById(installment.course);
            if (course && !course.studentsEnrolled.includes(installment.user)) {
                await Course.findByIdAndUpdate(installment.course, { $push: { studentsEnrolled: installment.user } });
            }
        }

        res.status(200).json({
            success: true, message: 'Installment payment verified successfully',
            data: {
                installmentId: installment._id, installmentNumber: installmentItem.installmentNumber,
                amount: installmentItem.amount, remainingBalance: installment.totalDue,
                allPaid
            }
        });
    } catch (error) {
        console.error('Error verifying installment payment:', error);
        res.status(500).json({ success: false, message: 'Failed to verify payment' });
    }
};

// ============ GET ALL INSTALLMENTS FOR INSTRUCTOR'S COURSES ============
exports.getInstructorInstallments = async (req, res) => {
    try {
        const instructorId = req.user.id;

        const courses = await Course.find({ instructors: instructorId }).select('_id courseName courseType thumbnail').lean();
        if (!courses.length) {
            return res.status(200).json({ success: true, data: [], summary: { totalStudents: 0, activePlans: 0, completedPlans: 0, totalDue: 0, totalPaid: 0, overdueCount: 0 } });
        }

        const courseIds = courses.map(c => c._id);
        const courseMap = {};
        courses.forEach(c => { courseMap[c._id.toString()] = c; });

        const installments = await Installment.find({ course: { $in: courseIds } })
            .populate('user', 'firstName lastName email')
            .populate('course', 'courseName thumbnail courseType')
            .sort({ createdAt: -1 })
            .lean();

        let totalDue = 0, totalPaid = 0, activePlans = 0, completedPlans = 0, overdueCount = 0;

        const enriched = installments.map(inst => {
            const pending = inst.schedule.filter(s => s.status === 'pending');
            const overdue = inst.schedule.filter(s => s.status === 'overdue');
            const paid = inst.schedule.filter(s => s.status === 'paid');
            const progress = inst.schedule.length > 0 ? Math.round((paid.length / inst.schedule.length) * 100) : 0;

            if (inst.isActive) activePlans++; else completedPlans++;
            totalDue += inst.totalDue || 0;
            totalPaid += inst.totalPaid || 0;
            overdueCount += overdue.length;

            return {
                _id: inst._id,
                student: inst.user,
                course: inst.course,
                installmentType: inst.installmentType,
                customCoursePrice: inst.customCoursePrice,
                initialPayment: inst.initialPayment,
                totalPaid: inst.totalPaid,
                totalDue: inst.totalDue,
                isActive: inst.isActive,
                createdAt: inst.createdAt,
                completedAt: inst.completedAt,
                nextDueDate: pending[0]?.dueDate || overdue[0]?.dueDate || null,
                nextInstallmentNumber: pending[0]?.installmentNumber || overdue[0]?.installmentNumber || null,
                schedule: inst.schedule,
                summary: {
                    totalInstallments: inst.schedule.length,
                    paid: paid.length,
                    pending: pending.length,
                    overdue: overdue.length,
                    progress,
                }
            };
        });

        res.status(200).json({
            success: true,
            data: enriched,
            summary: {
                totalStudents: installments.length,
                activePlans,
                completedPlans,
                totalDue,
                totalPaid,
                overdueCount,
            }
        });
    } catch (error) {
        console.error('Error fetching instructor installments:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch instructor installments' });
    }
};

// ============ MARK OFFLINE PAID (Instructor/Receptionist) ============
exports.markOfflinePaid = async (req, res) => {
    try {
        const instructorId = req.user.id;
        const { installmentId, installmentNumber } = req.body;

        if (!installmentId || installmentNumber === undefined) {
            return res.status(400).json({ success: false, message: 'Installment ID and number are required' });
        }

        const installment = await Installment.findById(installmentId);
        if (!installment) {
            return res.status(404).json({ success: false, message: 'Installment plan not found' });
        }

        // Verify instructor is linked to this course
        const course = await Course.findById(installment.course);
        if (!course) {
            return res.status(404).json({ success: false, message: 'Course not found' });
        }
        const isInstructorLinked = course.instructors && course.instructors.some(
            id => id.toString() === instructorId
        );
        if (!isInstructorLinked) {
            return res.status(403).json({ success: false, message: 'You are not assigned to this course' });
        }

        const installmentItem = installment.schedule.find(s => s.installmentNumber === installmentNumber);
        if (!installmentItem) {
            return res.status(404).json({ success: false, message: 'Installment not found in schedule' });
        }

        if (installmentItem.status === 'paid') {
            return res.status(400).json({ success: false, message: 'This installment is already paid' });
        }

        // Mark as paid
        installmentItem.status = 'paid';
        installmentItem.paidAt = new Date();
        installmentItem.paymentMethod = 'offline_cash';
        installmentItem.notes = `Marked as paid offline by instructor ${instructorId}`;

        installment.totalPaid += installmentItem.amount;
        installment.totalDue = Math.max(0, installment.totalDue - installmentItem.amount);

        // Advance to next pending
        const nextPending = installment.schedule.find(s => s.status === 'pending' || s.status === 'overdue');
        if (nextPending) {
            installment.nextInstallmentNumber = nextPending.installmentNumber;
            installment.nextDueDate = nextPending.dueDate;
        } else {
            installment.nextInstallmentNumber = installment.schedule.length + 1;
            installment.nextDueDate = null;
            // All paid — mark complete
            const allPaid = installment.schedule.filter(s => s.amount > 0).every(s => s.status === 'paid');
            if (allPaid) {
                installment.isActive = false;
                installment.completedAt = new Date();
            }
        }

        await installment.save();

        res.status(200).json({
            success: true,
            message: 'Installment marked as paid (offline)',
            data: {
                installmentId: installment._id,
                installmentNumber: installmentItem.installmentNumber,
                amount: installmentItem.amount,
                remainingBalance: installment.totalDue,
                allPaid: installment.schedule.filter(s => s.amount > 0).every(s => s.status === 'paid'),
            }
        });
    } catch (error) {
        console.error('Error marking offline payment:', error);
        res.status(500).json({ success: false, message: 'Failed to mark payment' });
    }
};

// ============ MARK OFFLINE ANY AMOUNT (Instructor/Receptionist) ============
exports.markOfflineAnyAmount = async (req, res) => {
    try {
        const instructorId = req.user.id;
        const { installmentId, amount } = req.body;

        if (!installmentId || !amount || amount <= 0) {
            return res.status(400).json({ success: false, message: 'Installment ID and valid amount are required' });
        }

        const installment = await Installment.findById(installmentId);
        if (!installment) {
            return res.status(404).json({ success: false, message: 'Installment plan not found' });
        }

        if (!installment.isActive) {
            return res.status(400).json({ success: false, message: 'This installment plan is already completed' });
        }

        // Verify instructor is linked to this course
        const course = await Course.findById(installment.course);
        if (!course) {
            return res.status(404).json({ success: false, message: 'Course not found' });
        }
        const isInstructorLinked = course.instructors && course.instructors.some(
            id => id.toString() === instructorId
        );
        if (!isInstructorLinked) {
            return res.status(403).json({ success: false, message: 'You are not assigned to this course' });
        }

        if (installment.totalDue <= 0) {
            return res.status(400).json({ success: false, message: 'No pending balance on this plan' });
        }

        const payAmount = Math.min(Number(amount), installment.totalDue);

        // Apply payment to pending/overdue installments in order
        let remaining = payAmount;
        const paidItems = [];
        for (const item of installment.schedule) {
            if (remaining <= 0) break;
            if (item.status === 'pending' || item.status === 'overdue') {
                if (remaining >= item.amount) {
                    // Fully pay this installment
                    item.status = 'paid';
                    item.paidAt = new Date();
                    item.paymentMethod = 'offline_cash';
                    item.notes = `Partial offline payment of ₹${payAmount} by instructor ${instructorId}`;
                    remaining -= item.amount;
                    paidItems.push({ installmentNumber: item.installmentNumber, amount: item.amount });
                } else {
                    // Partial pay — reduce the amount, keep as pending with reduced amount
                    const paidPart = remaining;
                    item.amount = item.amount - paidPart;
                    remaining = 0;
                    // Add a virtual paid entry for tracking
                    paidItems.push({ installmentNumber: item.installmentNumber, amount: paidPart, partial: true });
                }
            }
        }

        installment.totalPaid += payAmount;
        installment.totalDue = Math.max(0, installment.totalDue - payAmount);

        // Advance to next pending
        const nextPending = installment.schedule.find(s => s.status === 'pending' || s.status === 'overdue');
        if (nextPending) {
            installment.nextInstallmentNumber = nextPending.installmentNumber;
            installment.nextDueDate = nextPending.dueDate;
        } else {
            installment.nextInstallmentNumber = installment.schedule.length + 1;
            installment.nextDueDate = null;
            // Check if all paid
            const allPaid = installment.schedule.filter(s => s.amount > 0).every(s => s.status === 'paid');
            if (allPaid) {
                installment.isActive = false;
                installment.completedAt = new Date();
            }
        }

        await installment.save();

        res.status(200).json({
            success: true,
            message: `₹${payAmount.toLocaleString('en-IN')} recorded as offline payment`,
            data: {
                installmentId: installment._id,
                paidAmount: payAmount,
                remainingBalance: installment.totalDue,
                paidItems,
                allPaid: installment.schedule.filter(s => s.amount > 0).every(s => s.status === 'paid'),
            }
        });
    } catch (error) {
        console.error('Error marking offline any amount:', error);
        res.status(500).json({ success: false, message: 'Failed to process payment' });
    }
};

// ============ AUTO-MARK OVERDUE INSTALLMENTS (Cron Job) ============
exports.markOverdueInstallments = async () => {
    try {
        const now = new Date();
        const overdueInstallments = await Installment.find({ isActive: true, 'schedule.status': 'pending', 'schedule.dueDate': { $lt: now } });

        for (const installment of overdueInstallments) {
            let hasChanges = false;
            installment.schedule.forEach(item => {
                if (item.status === 'pending' && item.dueDate < now) {
                    item.status = 'overdue';
                    hasChanges = true;
                }
            });
            if (hasChanges) {
                const nextPending = installment.schedule.find(s => s.status === 'pending');
                if (nextPending) {
                    installment.nextInstallmentNumber = nextPending.installmentNumber;
                    installment.nextDueDate = nextPending.dueDate;
                }
                await installment.save();
            }
        }
        return { processed: overdueInstallments.length };
    } catch (error) {
        console.error('Error marking overdue installments:', error);
        throw error;
    }
};
