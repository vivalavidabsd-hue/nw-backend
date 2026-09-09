const mongoose = require('mongoose')

const testResultSchema = new mongoose.Schema({
  // Test info
  testName: {
    type: String,
    required: true,
    trim: true
  },
  testDate: {
    type: Date,
    required: true
  },
  maxMarks: {
    type: Number,
    required: true,
    min: 1
  },
  // Course reference (optional - for linking to specific course)
  course: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Course',
    default: null
  },
  // Instructor who uploaded
  uploadedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  // Results array - one per student
  results: [{
    student: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: false
    },
    studentName: {
      type: String,
      trim: true,
      default: ''
    },
    marksObtained: {
      type: Number,
      required: true,
      min: 0
    },
    percentage: {
      type: Number,
      required: true
    },
    rank: {
      type: Number,
      default: null
    },
    remarks: {
      type: String,
      trim: true,
      default: ''
    }
  }],
  // Status
  status: {
    type: String,
    enum: ['draft', 'published'],
    default: 'draft'
  },
  publishedAt: {
    type: Date,
    default: null
  }
}, { timestamps: true })

// Index for efficient queries
testResultSchema.index({ uploadedBy: 1, createdAt: -1 })
testResultSchema.index({ course: 1 })
testResultSchema.index({ 'results.student': 1 })
testResultSchema.index({ status: 1 })

module.exports = mongoose.model('TestResult', testResultSchema)