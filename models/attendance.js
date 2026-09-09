const mongoose = require('mongoose');

const attendanceSchema = new mongoose.Schema({
    course: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Course',
        required: true
    },
    date: {
        type: Date,
        required: true
    },
    records: [{
        student: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User'
        },
        present: {
            type: Boolean,
            default: false
        },
        slotTime: {
            type: String,
            default: ''
        },
        // New: For live attendance - track join/leave times for 60% calculation
        joinTime: {
            type: Date
        },
        leaveTime: {
            type: Date
        },
        totalAttendedMinutes: {
            type: Number,
            default: 0
        },
        sessionDurationMinutes: {
            type: Number,
            default: 0
        }
    }],
    markedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User'
    },
    // New: Instructor attendance for this session
    instructorAttendance: {
        present: {
            type: Boolean,
            default: false
        },
        markedAt: {
            type: Date
        },
        method: {
            type: String,
            enum: ['qr', 'live_auto', 'manual'],
            default: 'manual'
        },
        slotTime: {
            type: String,
            default: ''
        },
        totalAttendedMinutes: {
            type: Number,
            default: 0
        },
        sessionDurationMinutes: {
            type: Number,
            default: 0
        },
        attendedPercentage: {
            type: Number,
            default: 0
        }
    },
    createdAt: {
        type: Date,
        default: Date.now
    }
});

// Prevent duplicate attendance per course per day (per slotTime checked in code)
attendanceSchema.index({ course: 1, date: 1 });

module.exports = mongoose.model('Attendance', attendanceSchema);
