const mongoose = require('mongoose');

const studentRemovalSchema = new mongoose.Schema({
    student: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    },
    studentName: { type: String, required: true },
    studentEmail: { type: String, required: true },
    removals: [{
        courseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Course' },
        courseName: { type: String },
        enrolledAt: { type: Date },
        amountPaid: { type: Number, default: 0 },
        daysEnrolled: { type: Number, default: 0 },
        attendancePresent: { type: Number, default: 0 },
        attendanceTotal: { type: Number, default: 0 },
        attendancePercentage: { type: Number, default: 0 },
        refundAmount: { type: Number, default: 0 },
        refundReason: { type: String, default: '' },
        removedAt: { type: Date, default: Date.now },
        removedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    }],
    totalRefund: { type: Number, default: 0 },
    otpVerified: { type: Boolean, default: false },
    removedByEmail: { type: String },
}, { timestamps: true });

module.exports = mongoose.model('StudentRemoval', studentRemovalSchema);
