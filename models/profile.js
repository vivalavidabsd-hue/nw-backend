const mongoose = require('mongoose');

const profileSchema = new mongoose.Schema({
    gender: {
        type: String
    },
    dateOfBirth: {
        type: String
    },
    about: {
        type: String,
        trim: true
    },
    contactNumber: {
        type: Number,
        trim: true
    },
    // New: Instructor-specific fields
    academicAchievements: {
        type: String,
        trim: true,
        default: ''
    },
    education: {
        type: String,
        trim: true,
        default: ''
    },
    instructorType: {
        type: String,
        enum: ['online', 'offline', 'hybrid'],
        default: 'online'
    },
    // New: Profile completeness flag
    isProfileComplete: {
        type: Boolean,
        default: false
    }
});


module.exports = mongoose.model('Profile', profileSchema);