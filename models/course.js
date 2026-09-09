const mongoose = require('mongoose')

const courseSchema = new mongoose.Schema({
    courseName: {
        type: String
    },
    courseDescription: {
        type: String
    },
    instructor: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    instructors: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User'
    }],
    whatYouWillLearn: {
        type: String
    },
    courseContent: [
        {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Section'
        }
    ],
    ratingAndReviews: [
        {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'RatingAndReview'
        }
    ],
    price: {
        type: Number
    },
    thumbnail: {
        type: String
    },
    category: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Category'
    },
    tag: {
        type: [String],
        required: true
    },
    studentsEnrolled: [
        {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true
        }
    ],
    instructions: {
        type: [String]
    },
    courseType: {
        type: String,
        enum: ['online', 'offline', 'hybrid'],
        default: 'online'
    },
    deliveryType: {
        type: String,
        enum: ['recorded', 'live', 'both'],
        default: 'recorded'
    },
    // Course duration in months
    duration: {
        type: Number,
        default: 0,
        min: 0
    },
    // New: Live course streaming type - meeting (all video) vs broadcast (instructor only)
    liveStreamType: {
        type: String,
        enum: ['meeting', 'broadcast'],
        default: 'meeting'
    },
    liveSchedule: {
        days: {
            type: [String],
            enum: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'],
            default: []
        },
        startTime: {
            type: String,
            default: ''
        },
        endTime: {
            type: String,
            default: ''
        },
        timezone: {
            type: String,
            default: 'Asia/Kolkata'
        },
        slots: [
            {
                days: {
                    type: [String],
                    enum: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'],
                    default: []
                },
                startTime: {
                    type: String,
                    default: ''
                },
                endTime: {
                    type: String,
                    default: ''
                }
            }
        ]
    },
    status: {
        type: String,
        enum: ['Draft', 'Published']
    },
    // New: Installment configuration
    installmentConfig: {
        enabled: {
            type: Boolean,
            default: false
        },
        duration: {
            type: Number,
            default: 0,
            min: 0
        },
        monthlyAmount: {
            type: Number,
            default: 0,
            min: 0
        }
    },
    // New: For offline courses converted to online temporarily
    onlineConversion: {
        isConverted: {
            type: Boolean,
            default: false
        },
        convertedAt: {
            type: Date
        },
        convertedUntil: {
            type: Date
        },
        originalCourseType: {
            type: String,
            enum: ['online', 'offline', 'hybrid']
        }
    },
    createdAt: {
        type: Date,
    }
    ,
    updatedAt: {
        type: Date,
    }

});

module.exports = mongoose.model('Course', courseSchema);