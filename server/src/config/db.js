import mongoose from 'mongoose';
import { Appointment } from '../models/index.js';

export async function connectDatabase() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is required. Copy server/.env.example to server/.env.');
  mongoose.set('strictQuery', true);
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  } catch (error) {
    throw error;
  }
  await Appointment.createIndexes();
  return mongoose.connection;
}
