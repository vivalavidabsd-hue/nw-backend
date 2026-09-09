const mongoose = require("mongoose");

const enrollmentSchema = new mongoose.Schema({
  // Registration Info
  regNumber: { type: String, required: true, unique: true },
  
  // Student Reference
  student: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  email: { type: String, required: true },

  // Personal Details
  firstName: { type: String, required: true },
  lastName: { type: String, required: true },
  dob: { type: String },
  gender: { type: String },
  bloodGroup: { type: String },
  phone: { type: String },
  nationality: { type: String },
  category: { type: String },

  // Address
  address: { type: String },
  city: { type: String },
  state: { type: String },
  pincode: { type: String },

  // Father / Guardian
  fatherStatus: { type: String },
  fatherOccupation: { type: String },
  fatherServedDefense: { type: String, default: "no" },
  fatherServiceType: { type: String },
  fatherIsMartyr: { type: String, default: "no" },

  // Mother
  motherName: { type: String },
  motherOccupation: { type: String },
  motherPhone: { type: String },

  // Education
  lastSchool: { type: String },
  lastClass: { type: String },
  percentage: { type: String },

  // Defense Attempts
  priorAttempts: { type: String },
  attemptsCount: { type: String },
  lastAttemptYear: { type: String },
  ssbAttempted: { type: String, default: "no" },
  ssbResult: { type: String },
  ssbCenter: { type: String },

  // NCC & Sports
  nccCertificate: { type: String, default: "none" },
  sportsAchievement: { type: String, default: "none" },

  // Discount
  discountPercentage: { type: Number, default: 0 },
  discountBreakdown: [{
    label: { type: String },
    percent: { type: Number },
  }],

  // Additional
  isExDefence: { type: String, default: "no" },
  isMartyrChild: { type: String, default: "no" },
  firstGenerationLearner: { type: String, default: "no" },
  anyMedicalCondition: { type: String },
  emergencyContact: { type: String },
  emergencyRelation: { type: String },

  // Enrolled Courses
  enrolledCourses: [{
    courseId: { type: mongoose.Schema.Types.ObjectId, ref: "Course" },
    courseName: { type: String },
    enrolledAt: { type: Date, default: Date.now },
    amount: { type: Number },
    paymentMethod: { type: String, default: "online" },
    status: { type: String, default: "active" },
    removedAt: { type: Date },
    refundAmount: { type: Number, default: 0 },
    refundReason: { type: String, default: "" },
  }],

  // Meta
  enrolledBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  referredBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model("Enrollment", enrollmentSchema);
