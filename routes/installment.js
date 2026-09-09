const express = require('express');
const router = express.Router();

const { auth, isStudent, isInstructor } = require('../middleware/auth');

const {
    createInstallment,
    getInstallmentSchedule,
    getInstallmentByCourse,
    getMyInstallments,
    getInstructorInstallments,
    markOfflinePaid,
    markOfflineAnyAmount,
    payInstallment,
    payAnytime,
    verifyInstallmentPayment
} = require('../controllers/installment');

router.post('/create', auth, isStudent, createInstallment);
router.get('/schedule/:courseId', auth, isStudent, getInstallmentSchedule);
router.get('/course/:courseId', auth, isStudent, getInstallmentByCourse);
router.get('/my-installments', auth, isStudent, getMyInstallments);
router.get('/instructor-installments', auth, isInstructor, getInstructorInstallments);
router.post('/mark-offline-paid', auth, isInstructor, markOfflinePaid);
router.post('/mark-offline-anyamount', auth, isInstructor, markOfflineAnyAmount);
router.post('/pay', auth, isStudent, payInstallment);
router.post('/pay-anytime', auth, isStudent, payAnytime);
router.post('/verify', auth, isStudent, verifyInstallmentPayment);

module.exports = router;
