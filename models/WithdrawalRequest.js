const mongoose = require("mongoose");

const withdrawalRequestSchema = new mongoose.Schema({
  // Student who requested
  student: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  studentName: { type: String, required: true },
  studentEmail: { type: String, required: true },

  // Points being withdrawn
  points: { type: Number, required: true, min: 1 },

  // Payment method
  paymentMethod: { type: String, enum: ["upi", "bank"], required: true },

  // UPI details (if paymentMethod === 'upi')
  upiId: { type: String },
  upiPhone: { type: String },
  upiName: { type: String },

  // Bank details (if paymentMethod === 'bank')
  bankHolderName: { type: String },
  bankAccountNumber: { type: String },
  bankIfsc: { type: String },
  bankTransferMode: { type: String, enum: ["IMPS", "NEFT", "RTGS"] },

  // Status tracking
  status: { type: String, enum: ["pending", "paid", "rejected"], default: "pending" },

  // Instructor fills these when paying
  transactionId: { type: String },
  paidBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  paidAt: { type: Date },

  // Timestamps
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model("WithdrawalRequest", withdrawalRequestSchema);
