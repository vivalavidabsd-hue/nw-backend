#!/bin/bash
# Add an approved instructor email to the database
# Usage: ./add-instructor-email.sh email@example.com

if [ -z "$1" ]; then
  echo "Usage: $0 <email>"
  echo "Example: $0 teacher@example.com"
  exit 1
fi

EMAIL="$1"

cd "$(dirname "$0")" && node -e "
require('dotenv').config();
const mongoose = require('mongoose');
const ApprovedInstructorEmail = require('./models/ApprovedInstructorEmail');

mongoose.connect(process.env.DATABASE_URL).then(async () => {
  const exists = await ApprovedInstructorEmail.findOne({ email: '$EMAIL'.toLowerCase().trim() });
  if (exists) {
    console.log('Email already approved: $EMAIL');
    mongoose.disconnect();
    return;
  }
  await ApprovedInstructorEmail.create({ email: '$EMAIL'.toLowerCase().trim() });
  console.log('Approved instructor email added: $EMAIL');
  mongoose.disconnect();
}).catch(e => { console.error('Error:', e.message); process.exit(1); });
"
