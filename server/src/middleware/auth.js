import jwt from 'jsonwebtoken';
import { User } from '../models/index.js';

export async function requireAuth(req, res, next) {
  try {
    const token = req.cookies?.cb_session;
    if (!token) return res.status(401).json({ error: 'Please sign in to continue.' });
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(payload.sub).select('name email role phone timezone emergencyContacts emergencyInfo status');
    if (!user || user.status !== 'active') return res.status(401).json({ error: 'Session is no longer valid.' });
    req.user = user;
    next();
  } catch { return res.status(401).json({ error: 'Your session expired. Please sign in again.' }); }
}
export function allowRoles(...roles) { return (req, res, next) => roles.includes(req.user?.role) ? next() : res.status(403).json({ error: 'This action is not available for your account.' }); }
