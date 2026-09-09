const mongoose = require('mongoose');

const installmentSchema = new mongoose.Schema({
    user: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    course: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Course',
        required: true
    },
    installmentType: {
        type: String,
        enum: ['monthly', 'flexible'],
        required: true
    },
    customCoursePrice: {
        type: Number,
        required: true
    },
    initialPayment: {
        type: Number,
        default: 0
    },
    frequency: {
        type: Number,
        default: 1
    },
    frequencyUnit: {
        type: String,
        enum: ['days', 'weeks', 'months'],
        default: 'weeks'
    },
    installmentConfig: {
        duration: {
            type: Number,
            required: true
        },
        monthlyAmount: {
            type: Number,
            required: true
        },
        totalAmount: {
            type: Number,
            required: true
        }
    },
    schedule: [{
        installmentNumber: {
            type: Number,
            required: true
        },
        dueDate: {
            type: Date,
            required: true
        },
        amount: {
            type: Number,
            required: true
        },
        status: {
            type: String,
            enum: ['pending', 'paid', 'overdue', 'failed'],
            default: 'pending'
        },
        paidAt: Date,
        paymentId: String,
        razorpayOrderId: String,
        razorpayPaymentId: String
    }],
    totalPaid: {
        type: Number,
        default: 0
    },
    totalDue: {
        type: Number,
        required: true
    },
    nextDueDate: Date,
    nextInstallmentNumber: {
        type: Number,
        default: 1
    },
    isActive: {
        type: Boolean,
        default: true
    },
    completedAt: Date
}, { timestamps: true });

// Indexes
installmentSchema.index({ user: 1, course: 1 }, { unique: true });
installmentSchema.index({ user: 1, isActive: 1 });
installmentSchema.index({ nextDueDate: 1, isActive: 1 });

module.exports = mongoose.model('Installment', installmentSchema);
