#!/usr/bin/env node
/**
 * NW Discount Manager
 * 
 * Usage:
 *   node manage-discounts.js list                    — List all enrollments with discounts
 *   node manage-discounts.js list --json             — List as JSON
 *   node manage-discounts.js update <enrollmentId> <percent>  — Set discount for a student
 *   node manage-discounts.js update <enrollmentId> <percent> --reason "Martyr child"  — Set with reason
 *   node manage-discounts.js recalc <enrollmentId>   — Recalculate discount from form data
 *   node manage-discounts.js recalc-all              — Recalculate all discounts
 *   node manage-discounts.js config                  — Show current discount config
 *   node manage-discounts.js config <field> <value>  — Update a config value (e.g. exDefence 15)
 */

require('dotenv').config({ path: __dirname + '/.env' });
const mongoose = require('mongoose');

const MONGO_URI = process.env.DATABASE_URL;

// Discount config — matches frontend DISCOUNT_CONFIG
const DISCOUNT_CONFIG = {
  exDefence: 10,
  martyrChild: 15,
  attempts: { 1: 5, 2: 8, '3+': 12 },
  ssbAttempted: 5,
  ssbResult: { 'Screened Out': 5, 'Conference Out': 10, 'Recommended': 15 },
  ncc: { 'A Grade': 8, 'B Grade': 5, 'C Grade': 3 },
  sports: { 'National': 7, 'State': 5, 'District': 3 },
  category: { 'SC': 5, 'ST': 5, 'EWS': 5 },
  firstGeneration: 5,
  maxDiscount: 40,
};

// Schema (minimal — just what we need)
const enrollmentSchema = new mongoose.Schema({
  regNumber: String,
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  email: String,
  firstName: String,
  lastName: String,
  isExDefence: String,
  isMartyrChild: String,
  attemptsCount: String,
  ssbAttempted: String,
  ssbResult: String,
  discountPercentage: { type: Number, default: 0 },
  discountBreakdown: [{ label: String, percent: Number }],
  createdAt: Date,
}, { strict: false });

const Enrollment = mongoose.model('Enrollment', enrollmentSchema);

function calculateDiscount(data) {
  let total = 0;
  const breakdown = [];

  if (data.isExDefence === 'yes') {
    total += DISCOUNT_CONFIG.exDefence;
    breakdown.push({ label: 'Ex-Defence Ward', percent: DISCOUNT_CONFIG.exDefence });
  }
  if (data.isMartyrChild === 'yes') {
    total += DISCOUNT_CONFIG.martyrChild;
    breakdown.push({ label: "Martyr's Child", percent: DISCOUNT_CONFIG.martyrChild });
  }
  if (data.fatherIsMartyr === 'yes') {
    total += DISCOUNT_CONFIG.martyrChild;
    breakdown.push({ label: 'Father is Martyr', percent: DISCOUNT_CONFIG.martyrChild });
  }
  if (data.attemptsCount) {
    const count = parseInt(data.attemptsCount);
    const key = count >= 3 ? '3+' : count.toString();
    if (DISCOUNT_CONFIG.attempts[key]) {
      total += DISCOUNT_CONFIG.attempts[key];
      breakdown.push({ label: `${count} Defense Attempt${count > 1 ? 's' : ''}`, percent: DISCOUNT_CONFIG.attempts[key] });
    }
  }
  if (data.ssbAttempted === 'yes') {
    total += DISCOUNT_CONFIG.ssbAttempted;
    breakdown.push({ label: 'SSB Interview Attempted', percent: DISCOUNT_CONFIG.ssbAttempted });
  }
  if (data.ssbAttempted === 'yes' && data.ssbResult && DISCOUNT_CONFIG.ssbResult[data.ssbResult]) {
    total += DISCOUNT_CONFIG.ssbResult[data.ssbResult];
    breakdown.push({ label: `SSB: ${data.ssbResult}`, percent: DISCOUNT_CONFIG.ssbResult[data.ssbResult] });
  }
  if (data.nccCertificate && data.nccCertificate !== 'none' && DISCOUNT_CONFIG.ncc[data.nccCertificate]) {
    total += DISCOUNT_CONFIG.ncc[data.nccCertificate];
    breakdown.push({ label: `NCC ${data.nccCertificate}`, percent: DISCOUNT_CONFIG.ncc[data.nccCertificate] });
  }
  if (data.sportsAchievement && data.sportsAchievement !== 'none' && DISCOUNT_CONFIG.sports[data.sportsAchievement]) {
    total += DISCOUNT_CONFIG.sports[data.sportsAchievement];
    breakdown.push({ label: `${data.sportsAchievement} Level Sports`, percent: DISCOUNT_CONFIG.sports[data.sportsAchievement] });
  }
  if (data.category && DISCOUNT_CONFIG.category[data.category]) {
    total += DISCOUNT_CONFIG.category[data.category];
    breakdown.push({ label: `${data.category} Category`, percent: DISCOUNT_CONFIG.category[data.category] });
  }
  if (data.firstGenerationLearner === 'yes') {
    total += DISCOUNT_CONFIG.firstGeneration;
    breakdown.push({ label: 'First Generation Learner', percent: DISCOUNT_CONFIG.firstGeneration });
  }

  return { total: Math.min(total, DISCOUNT_CONFIG.maxDiscount), breakdown };
}

async function connect() {
  await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 10000 });
}

async function listEnrollments(jsonMode) {
  const enrollments = await Enrollment.find({})
    .select('regNumber firstName lastName email discountPercentage discountBreakdown isExDefence isMartyrChild attemptsCount ssbAttempted ssbResult createdAt')
    .sort({ createdAt: -1 })
    .lean();

  if (jsonMode) {
    console.log(JSON.stringify(enrollments, null, 2));
    return;
  }

  if (enrollments.length === 0) {
    console.log('No enrollments found.');
    return;
  }

  console.log(`\n  Found ${enrollments.length} enrollment(s)\n`);
  console.log('  ' + '-'.repeat(90));
  console.log(`  ${'Reg Number'.padEnd(20)} ${'Name'.padEnd(25)} ${'Discount'.padEnd(10)} Breakdown`);
  console.log('  ' + '-'.repeat(90));

  for (const e of enrollments) {
    const name = `${e.firstName} ${e.lastName}`.substring(0, 24);
    const disc = `${e.discountPercentage || 0}%`;
    const breakdown = (e.discountBreakdown || []).map(b => `${b.label} (+${b.percent}%)`).join(', ') || '—';
    console.log(`  ${(e.regNumber || 'N/A').padEnd(20)} ${name.padEnd(25)} ${disc.padEnd(10)} ${breakdown}`);
  }
  console.log();
}

async function updateDiscount(enrollmentId, percent, reason) {
  const discount = Math.min(Math.max(parseInt(percent) || 0, 0), DISCOUNT_CONFIG.maxDiscount);
  const breakdown = reason ? [{ label: reason, percent: discount }] : [];

  const enrollment = await Enrollment.findByIdAndUpdate(
    enrollmentId,
    { discountPercentage: discount, discountBreakdown: breakdown, updatedAt: new Date() },
    { new: true }
  );

  if (!enrollment) {
    console.error(`  Enrollment not found: ${enrollmentId}`);
    process.exit(1);
  }

  console.log(`  Updated ${enrollment.regNumber} (${enrollment.firstName} ${enrollment.lastName})`);
  console.log(`  Discount: ${discount}%`);
  if (reason) console.log(`  Reason: ${reason}`);
}

async function recalcEnrollment(enrollment) {
  const { total, breakdown } = calculateDiscount(enrollment);
  await Enrollment.findByIdAndUpdate(enrollment._id, {
    discountPercentage: total,
    discountBreakdown: breakdown,
    updatedAt: new Date(),
  });
  return { total, breakdown };
}

async function recalcAll() {
  const enrollments = await Enrollment.find({}).lean();
  let updated = 0;

  for (const e of enrollments) {
    const { total } = await recalcEnrollment(e);
    if (total !== (e.discountPercentage || 0)) {
      console.log(`  ${e.regNumber} (${e.firstName} ${e.lastName}): ${e.discountPercentage || 0}% → ${total}%`);
      updated++;
    }
  }

  console.log(`\n  Recalculated ${enrollments.length} enrollments, ${updated} updated.`);
}

function showConfig() {
  console.log('\n  Discount Configuration:\n');
  console.log('  --- Identity ---');
  console.log(`    Ex-Defence Ward:     ${DISCOUNT_CONFIG.exDefence}%`);
  console.log(`    Martyr's Child:      ${DISCOUNT_CONFIG.martyrChild}%`);
  console.log(`    Father is Martyr:    ${DISCOUNT_CONFIG.martyrChild}%`);
  console.log(`    SC Category:         ${DISCOUNT_CONFIG.category.SC}%`);
  console.log(`    ST Category:         ${DISCOUNT_CONFIG.category.ST}%`);
  console.log(`    EWS Category:        ${DISCOUNT_CONFIG.category.EWS}%`);
  console.log(`    First Gen Learner:   ${DISCOUNT_CONFIG.firstGeneration}%`);
  console.log('\n  --- Defense Attempts ---');
  console.log(`    1 Attempt:           ${DISCOUNT_CONFIG.attempts[1]}%`);
  console.log(`    2 Attempts:          ${DISCOUNT_CONFIG.attempts[2]}%`);
  console.log(`    3+ Attempts:         ${DISCOUNT_CONFIG.attempts['3+']}%`);
  console.log(`    SSB Attempted:       ${DISCOUNT_CONFIG.ssbAttempted}%`);
  console.log(`    SSB Screened Out:    ${DISCOUNT_CONFIG.ssbResult['Screened Out']}%`);
  console.log(`    SSB Conference Out:  ${DISCOUNT_CONFIG.ssbResult['Conference Out']}%`);
  console.log(`    SSB Recommended:     ${DISCOUNT_CONFIG.ssbResult['Recommended']}%`);
  console.log('\n  --- NCC & Sports ---');
  console.log(`    NCC A Grade:         ${DISCOUNT_CONFIG.ncc['A Grade']}%`);
  console.log(`    NCC B Grade:         ${DISCOUNT_CONFIG.ncc['B Grade']}%`);
  console.log(`    NCC C Grade:         ${DISCOUNT_CONFIG.ncc['C Grade']}%`);
  console.log(`    National Sports:     ${DISCOUNT_CONFIG.sports['National']}%`);
  console.log(`    State Sports:        ${DISCOUNT_CONFIG.sports['State']}%`);
  console.log(`    District Sports:     ${DISCOUNT_CONFIG.sports['District']}%`);
  console.log(`\n    Max Discount:        ${DISCOUNT_CONFIG.maxDiscount}%`);
  console.log();
}

// Main
const [,, cmd, ...args] = process.argv;

// Config doesn't need DB connection
if (cmd === 'config' && args.length === 0) {
  showConfig();
  process.exit(0);
}

// Help / no command — also doesn't need DB
if (!cmd) {
  console.log(`
  NW Discount Manager

  Commands:
    list                          List all enrollments with discounts
    list --json                   List as JSON
    update <id> <percent>         Set discount for a student
    update <id> <percent> --reason "text"  Set with reason
    recalc <id>                   Recalculate discount from form data
    recalc --all                  Recalculate all discounts
    config                        Show discount config
  `);
  process.exit(0);
}

(async () => {
  await connect();

  switch (cmd) {
    case 'list':
      await listEnrollments(args.includes('--json'));
      break;

    case 'update':
      if (args.length < 2) {
        console.error('  Usage: node manage-discounts.js update <enrollmentId> <percent> [--reason "text"]');
        process.exit(1);
      }
      const reasonIdx = args.indexOf('--reason');
      const reason = reasonIdx >= 0 ? args.slice(reasonIdx + 1).join(' ') : null;
      await updateDiscount(args[0], args[1], reason);
      break;

    case 'recalc':
      if (args[0] === '--all') {
        await recalcAll();
      } else if (args[0]) {
        const e = await Enrollment.findById(args[0]).lean();
        if (!e) { console.error('  Enrollment not found'); process.exit(1); }
        const { total, breakdown } = await recalcEnrollment(e);
        console.log(`  ${e.regNumber} (${e.firstName} ${e.lastName}): ${total}%`);
        breakdown.forEach(b => console.log(`    +${b.percent}% ${b.label}`));
      } else {
        console.error('  Usage: node manage-discounts.js recalc <enrollmentId> | recalc --all');
        process.exit(1);
      }
      break;

    case 'config':
      if (args.length === 0) {
        showConfig();
      } else {
        console.log('  Config editing not yet implemented — edit DISCOUNT_CONFIG in this file directly.');
      }
      break;

    default:
      console.error(`  Unknown command: ${cmd}`);
      process.exit(1);
  }

  await mongoose.disconnect();
})();
