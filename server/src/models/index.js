import mongoose from 'mongoose';

const { Schema, model } = mongoose;
const emergencyContact = new Schema({ name: { type: String, required: true, maxlength: 80 }, phone: { type: String, required: true, maxlength: 30 }, relationship: { type: String, maxlength: 40 } }, { _id: false });
const emergencyInfoSchema = new Schema({
  bloodGroup: { type: String, maxlength: 10 },
  allergies: { type: String, maxlength: 500 },
  conditions: { type: String, maxlength: 500 },
  medications: { type: String, maxlength: 500 }
}, { _id: false });
const userSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 100 }, email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true }, passwordHash: { type: String, required: true, select: false }, role: { type: String, enum: ['patient', 'clinic'], default: 'patient' }, phone: { type: String, trim: true, maxlength: 30 }, timezone: { type: String, default: 'Asia/Kolkata' }, emergencyContacts: [emergencyContact], emergencyInfo: emergencyInfoSchema, savedClinics: [{ type: Schema.Types.ObjectId, ref: 'Clinic' }], consent: { privacyAcceptedAt: Date, termsAcceptedAt: Date }, passwordResetHash: { type: String, select: false }, passwordResetExpires: { type: Date, select: false }, status: { type: String, enum: ['active', 'disabled'], default: 'active' }
}, { timestamps: true });
const clinicSchema = new Schema({ owner: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true }, name: { type: String, required: true, trim: true, maxlength: 120 }, verified: { type: Boolean, default: false }, verificationStatus: { type: String, enum: ['unverified', 'pending', 'verified', 'rejected'], default: 'unverified' }, specialty: { type: String, required: true, maxlength: 80 }, address: { type: String, required: true, maxlength: 240 }, phone: { type: String, maxlength: 30 }, location: { type: Schema.Types.Mixed, default: undefined }, openingHours: { type: String, default: 'Please contact the clinic for current hours.' }, slotMinutes: { type: Number, min: 10, max: 120, default: 30 }, active: { type: Boolean, default: false } }, { timestamps: true });
clinicSchema.index({ location: '2dsphere' });
const appointmentSchema = new Schema({ patient: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true }, clinic: { type: Schema.Types.ObjectId, ref: 'Clinic', required: true, index: true }, date: { type: Date, required: true }, slotKey: { type: Number, required: true }, reason: { type: String, required: true, maxlength: 1000 }, status: { type: String, enum: ['pending', 'confirmed', 'rejected', 'cancelled', 'completed'], default: 'pending', index: true }, activeSlot: { type: Boolean, default: true }, patientNote: { type: String, maxlength: 500 } }, { timestamps: true });
appointmentSchema.index({ clinic: 1, slotKey: 1, activeSlot: 1 }, { unique: true, partialFilterExpression: { activeSlot: true } });
const reportSchema = new Schema({ patient: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true }, title: { type: String, required: true, maxlength: 120 }, category: { type: String, default: 'Other', maxlength: 50 }, reportDate: { type: Date, default: Date.now }, storageKey: { type: String, required: true, select: false }, originalName: { type: String, required: true, maxlength: 180 }, mimeType: { type: String, required: true }, size: { type: Number, required: true }, notes: { type: String, maxlength: 1000 }, tags: [{ type: String, maxlength: 30 }] }, { timestamps: true });
const reminderSchema = new Schema({ patient: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true }, title: { type: String, required: true, maxlength: 120 }, type: { type: String, enum: ['medication', 'appointment', 'routine', 'care'], default: 'routine' }, scheduledAt: { type: Date, required: true }, recurrence: { type: String, enum: ['once', 'daily', 'weekly'], default: 'once' }, timezone: { type: String, default: 'Asia/Kolkata' }, active: { type: Boolean, default: true }, completions: [{ completedAt: { type: Date, default: Date.now } }] }, { timestamps: true });
const careTaskSchema = new Schema({ patient: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true }, title: { type: String, required: true, maxlength: 160 }, dueAt: Date, completedAt: Date, source: { type: String, enum: ['user', 'agent'], default: 'user' }, authorizedAt: Date }, { timestamps: true });
const conversationSchema = new Schema({ user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true }, messages: [{ role: { type: String, enum: ['user', 'assistant'], required: true }, content: { type: String, required: true, maxlength: 5000 }, createdAt: { type: Date, default: Date.now } }], expiresAt: { type: Date, default: () => new Date(Date.now() + 30 * 86400000), index: { expires: 0 } } }, { timestamps: true });
const notificationSchema = new Schema({ user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true }, type: { type: String, required: true }, message: { type: String, required: true, maxlength: 500 }, channel: { type: String, enum: ['in_app', 'email', 'sms'], default: 'in_app' }, status: { type: String, enum: ['scheduled', 'attempted', 'delivered', 'failed'], default: 'delivered' }, readAt: Date }, { timestamps: true });
const auditSchema = new Schema({ actor: { type: Schema.Types.ObjectId, ref: 'User', required: true }, action: { type: String, required: true }, resourceType: String, resourceId: String, metadata: { type: Schema.Types.Mixed } }, { timestamps: true });
const availabilitySchema = new Schema({
  clinic: { type: Schema.Types.ObjectId, ref: 'Clinic', required: true, index: true },
  weekday: { type: Number, required: true, min: 0, max: 6 },
  startMinutes: { type: Number, required: true, min: 0, max: 1439 },
  endMinutes: { type: Number, required: true, min: 1, max: 1440 },
  active: { type: Boolean, default: true }
}, { timestamps: true });
availabilitySchema.index({ clinic: 1, weekday: 1, startMinutes: 1 }, { unique: true });
const directConversationSchema = new Schema({
  participants: [{ type: Schema.Types.ObjectId, ref: 'User', required: true }],
  clinic: { type: Schema.Types.ObjectId, ref: 'Clinic', required: true },
  messages: [{
    sender: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    body: { type: String, required: true, trim: true, maxlength: 2000 },
    readAt: Date,
    createdAt: { type: Date, default: Date.now }
  }]
}, { timestamps: true });
directConversationSchema.index({ clinic: 1, participants: 1 }, { unique: true });

export const User = model('User', userSchema);
export const Clinic = model('Clinic', clinicSchema);
export const Appointment = model('Appointment', appointmentSchema);
export const HealthReport = model('HealthReport', reportSchema);
export const Reminder = model('Reminder', reminderSchema);
export const CareTask = model('CareTask', careTaskSchema);
export const Conversation = model('Conversation', conversationSchema);
export const Notification = model('Notification', notificationSchema);
export const AuditLog = model('AuditLog', auditSchema);
export const Availability = model('Availability', availabilitySchema);
export const DirectConversation = model('DirectConversation', directConversationSchema);
