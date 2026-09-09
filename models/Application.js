const mongoose = require('mongoose');

const callLogSchema = new mongoose.Schema({
    calledBy: { type: String, required: true },
    calledAt: { type: Date, default: Date.now },
    summary: { type: String, trim: true },
    outcome: {
        type: String,
        enum: ['answered', 'no_answer', 'busy', 'wrong_number', 'callback_requested', 'not_interested', 'other'],
        default: 'other',
    },
    nextAction: { type: String, trim: true },
}, { _id: true, timestamps: true });

const applicationSchema = new mongoose.Schema({
    fullName: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true },
    email: { type: String, trim: true, default: '' },
    interestedCourse: { type: String, trim: true, default: '' },
    source: {
        type: String,
        enum: ['walk_in', 'phone_call', 'website', 'social_media', 'referral', 'advertisement', 'other'],
        default: 'other',
    },
    stage: {
        type: String,
        enum: ['new_lead', 'follow_up', 'contacted', 'interested', 'registered', 'rejected'],
        default: 'new_lead',
    },
    description: { type: String, trim: true, default: '' },
    priority: {
        type: String,
        enum: ['low', 'medium', 'high'],
        default: 'medium',
    },
    followUpDate: { type: Date },
    callAttempts: { type: Number, default: 0 },
    callLogs: [callLogSchema],
    assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    notes: { type: String, trim: true, default: '' },
    registrationAmount: { type: Number, default: 0 },
}, { timestamps: true });

applicationSchema.index({ stage: 1 });
applicationSchema.index({ phone: 1 });
applicationSchema.index({ followUpDate: 1 });

module.exports = mongoose.model('Application', applicationSchema);
