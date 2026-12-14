import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomBytes, createHash } from 'node:crypto';
import mongoose from 'mongoose';
import { z } from 'zod';
import { User, Clinic, AuditLog } from '../models/index.js';
import { requireAuth } from '../middleware/auth.js';
import { authSchema } from '../utils/validators.js';

const router = Router();
router.use((req,res,next)=>{
  if(mongoose.connection.readyState!==1)return res.status(503).json({error:'Database unavailable. Start MongoDB or configure MONGODB_URI, then try again.'});
  next();
});
const cookieOptions = () => ({ httpOnly: true, secure: process.env.COOKIE_SECURE === 'true', sameSite: 'lax', path: '/', maxAge: 8 * 60 * 60 * 1000 });
function issueSession(user, res) { const token = jwt.sign({ sub: user.id }, process.env.JWT_SECRET, { expiresIn: '8h', issuer: 'carebridge-ai' }); res.cookie('cb_session', token, cookieOptions()); }
router.post('/register', async (req, res, next) => {
  try {
    const data = authSchema.parse(req.body);
    if (!data.name) return res.status(400).json({ error: 'Name is required.' });
    const passwordHash = await bcrypt.hash(data.password, 12);
    const user = await User.create({ name: data.name, email: data.email, passwordHash, role: data.role || 'patient', phone: data.phone, consent: { privacyAcceptedAt: new Date(), termsAcceptedAt: new Date() } });
    if (user.role === 'clinic') await Clinic.create({ owner: user._id, name: `${user.name}'s clinic`, specialty: 'General practice', address: 'Add your clinic address', verificationStatus: 'pending' });
    issueSession(user, res);
    await AuditLog.create({ actor: user._id, action: 'account.register', resourceType: 'User', resourceId: user.id });
    res.status(201).json({ user: publicUser(user) });
  } catch (err) { if (err?.code === 11000) return res.status(409).json({ error: 'An account with this email already exists.' }); next(err); }
});
router.post('/login', async (req, res, next) => {
  try { const data = authSchema.pick({ email: true, password: true }).parse(req.body); const user = await User.findOne({ email: data.email }).select('+passwordHash'); if (!user || !await bcrypt.compare(data.password, user.passwordHash) || user.status !== 'active') return res.status(401).json({ error: 'Email or password is incorrect.' }); issueSession(user, res); await AuditLog.create({ actor: user._id, action: 'account.login', resourceType: 'User', resourceId: user.id }); res.json({ user: publicUser(user) }); }
  catch (err) { next(err); }
});
router.post('/logout', (req, res) => { res.clearCookie('cb_session', { httpOnly: true, secure: process.env.COOKIE_SECURE === 'true', sameSite: 'lax', path: '/' }); res.json({ ok: true }); });
router.post('/password/forgot', async (req, res, next) => {
  try {
    const { email } = z.object({ email: z.string().email().max(254).transform(v => v.toLowerCase()) }).parse(req.body);
    const user = await User.findOne({ email, status: 'active' }).select('+passwordResetHash +passwordResetExpires');
    if (user) {
      const token = randomBytes(32).toString('hex');
      user.passwordResetHash = createHash('sha256').update(token).digest('hex');
      user.passwordResetExpires = new Date(Date.now() + 30 * 60 * 1000);
      await user.save();
      await AuditLog.create({ actor: user._id, action: 'account.password_reset_requested', resourceType: 'User', resourceId: user.id });
      if (process.env.NODE_ENV !== 'production') return res.json({ ok: true, developmentResetToken: token });
    }
    res.json({ ok: true });
  } catch (err) { next(err); }
});
router.post('/password/reset', async (req, res, next) => {
  try {
    const data = z.object({ token: z.string().length(64), password: z.string().min(6).max(128) }).strict().parse(req.body);
    const hash = createHash('sha256').update(data.token).digest('hex');
    const user = await User.findOne({ passwordResetHash: hash, passwordResetExpires: { $gt: new Date() }, status: 'active' }).select('+passwordHash +passwordResetHash +passwordResetExpires');
    if (!user) return res.status(400).json({ error: 'This reset link is invalid or has expired.' });
    user.passwordHash = await bcrypt.hash(data.password, 12);
    user.passwordResetHash = undefined;
    user.passwordResetExpires = undefined;
    await user.save();
    await AuditLog.create({ actor: user._id, action: 'account.password_reset', resourceType: 'User', resourceId: user.id });
    res.clearCookie('cb_session', { httpOnly: true, secure: process.env.COOKIE_SECURE === 'true', sameSite: 'lax', path: '/' });
    res.json({ ok: true });
  } catch (err) { next(err); }
});
router.get('/me', requireAuth, async (req, res) => { const clinic = req.user.role === 'clinic' ? await Clinic.findOne({ owner: req.user._id }).select('-location') : undefined; res.json({ user: publicUser(req.user), clinic }); });
router.patch('/profile', requireAuth, async (req, res, next) => {
  try { const schema = z.object({ name: z.string().trim().min(2).max(100).optional(), phone: z.string().trim().max(30).optional(), timezone: z.string().max(80).optional(), emergencyContacts: z.array(z.object({ name: z.string().trim().min(1).max(80), phone: z.string().trim().min(1).max(30), relationship: z.string().max(40).optional() })).max(5).optional(), emergencyInfo: z.object({bloodGroup:z.string().max(10).optional(),allergies:z.string().max(500).optional(),conditions:z.string().max(500).optional(),medications:z.string().max(500).optional()}).strict().optional() }).strict(); const changes = schema.parse(req.body); Object.assign(req.user, changes); await req.user.save(); res.json({ user: publicUser(req.user) }); } catch (err) { next(err); }
});
router.delete('/account', requireAuth, async (req, res, next) => { try { req.user.status = 'disabled'; req.user.email = `deleted-${req.user.id}@invalid.local`; await req.user.save(); res.clearCookie('cb_session', cookieOptions()); res.json({ ok: true }); } catch (err) { next(err); } });
function publicUser(user) { return { id: user.id, name: user.name, email: user.email, role: user.role, phone: user.phone || '', timezone: user.timezone, emergencyContacts: user.emergencyContacts || [], emergencyInfo: user.emergencyInfo || {} }; }
export default router;
