import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import { User, Clinic } from './src/models/index.js';

const mongoUrl = process.env.MONGODB_URI;
if (!mongoUrl) throw new Error('MONGODB_URI is required.');
const host = new URL(mongoUrl).hostname.toLowerCase();
if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
  throw new Error('Demo clinic seeding is limited to a local MongoDB instance.');
}
if (process.env.NODE_ENV === 'production') {
  throw new Error('Demo clinics cannot be seeded when NODE_ENV=production.');
}

const demos = [
  { slug: 'apple-hospital', name: 'Apple Hospital (Demo)' },
  { slug: 'city-hospital', name: 'City Hospital (Demo)' },
  { slug: 'apollo-hospital', name: 'Apollo Hospital (Demo)' }
];

try {
  await mongoose.connect(mongoUrl, { serverSelectionTimeoutMS: 5000 });
  for (const demo of demos) {
    const email = `carebridge-demo-${demo.slug}@invalid.local`;
    let owner = await User.findOne({ email });
    if (!owner) {
      owner = await User.create({
        name: `Disabled demo owner — ${demo.name}`,
        email,
        passwordHash: await bcrypt.hash(randomBytes(32).toString('hex'), 12),
        role: 'clinic',
        status: 'disabled'
      });
    }
    await Clinic.findOneAndUpdate(
      { owner: owner._id },
      { $setOnInsert: {
        name: demo.name,
        specialty: 'Demo hospital',
        address: 'Demo listing — location not provided',
        openingHours: 'Demo listing only — not a real provider',
        verificationStatus: 'unverified',
        verified: false,
        active: true
      } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  }
  console.log(`Ensured ${demos.length} clearly labeled demo clinics in local MongoDB.`);
} finally {
  await mongoose.disconnect();
}
