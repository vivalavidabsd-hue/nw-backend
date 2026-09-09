const mongoose = require('mongoose');

const accessEmailSchema = new mongoose.Schema({
    email: {
        type: String,
        required: true,
        unique: true,
        lowercase: true,
        trim: true
    },
    level: {
        type: String,
        enum: ['top', 'mid'],
        required: true
    },
    // For mid-level: specific pages this email can access
    allowedPages: [{
        type: String
    }],
    addedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User'
    },
    isActive: {
        type: Boolean,
        default: true
    }
}, { timestamps: true });

module.exports = mongoose.model('AccessEmail', accessEmailSchema);