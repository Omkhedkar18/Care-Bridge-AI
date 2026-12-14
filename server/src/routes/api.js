import { Router } from 'express';
import multer from 'multer';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { Appointment, AuditLog, Availability, CareTask, Clinic, HealthReport, Notification, Reminder, User } from '../models/index.js';
import { allowRoles, requireAuth } from '../middleware/auth.js';
import { appointmentSchema, coordsSchema, reminderSchema } from '../utils/validators.js';
import { findNearby } from '../services/nearby.js';
import { executeConfirmedTool } from '../agents/tooling.js';

const router = Router();
router.use(requireAuth);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: (Number(process.env.MAX_UPLOAD_MB) || 10) * 1024 * 1024, files: 1 } });
const privateDir = path.resolve(process.env.UPLOAD_DIR || './private-uploads');
const pageParams = (req) => ({ limit: Math.min(Math.max(Number(req.query.limit) || 20, 1), 100), page: Math.max(Number(req.query.page) || 1, 1) });
const asPublicClinic = (c) => { const coordinates=c.location?.coordinates; const hasPoint=Array.isArray(coordinates)&&coordinates.length===2; const query=hasPoint?`${coordinates[1]},${coordinates[0]}`:c.address; return { id:c.id, name:c.name, specialty:c.specialty, address:c.address, phone:c.phone, verified:c.verified, verificationStatus:c.verificationStatus, openingHours:c.openingHours, location:hasPoint?{lat:coordinates[1],lon:coordinates[0]}:null, directionsUrl:`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query||'')}` }; };
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const audit = (actor, action, resourceType, resourceId) => AuditLog.create({ actor, action, resourceType, resourceId: String(resourceId) }).catch(() => {});

router.get('/dashboard', async (req, res, next) => {
  try {
    if (req.user.role === 'clinic') {
      const clinic = await Clinic.findOne({ owner: req.user._id }); if (!clinic) return res.status(404).json({ error: 'Clinic profile not found.' });
      const [pending, upcoming, completed] = await Promise.all([Appointment.countDocuments({ clinic: clinic._id, status: 'pending' }), Appointment.countDocuments({ clinic: clinic._id, status: 'confirmed', date: { $gte: new Date() } }), Appointment.countDocuments({ clinic: clinic._id, status: 'completed' })]);
      const requests = await Appointment.find({ clinic: clinic._id, status: { $in: ['pending','confirmed'] } }).sort({ date: 1 }).limit(8).populate('patient', 'name').select('date reason status patient');
      return res.json({ role: 'clinic', clinic: asPublicClinic(clinic), metrics: { pending, upcoming, completed }, appointments: requests });
    }
    const now = new Date(); const [appointments, reminders, reports, contacts] = await Promise.all([
      Appointment.find({ patient: req.user._id, status: { $in: ['pending','confirmed'] }, date: { $gte: now } }).sort({ date: 1 }).limit(5).populate('clinic', 'name specialty address verified'),
      Reminder.find({ patient: req.user._id, active: true, scheduledAt: { $gte: new Date(now.getTime()-12*60*60*1000), $lte: new Date(now.getTime()+24*60*60*1000) } }).sort({ scheduledAt: 1 }).limit(8),
      HealthReport.find({ patient: req.user._id }).sort({ reportDate: -1 }).limit(4).select('-storageKey'),
      Promise.resolve(req.user.emergencyContacts || [])
    ]);
    res.json({ role: 'patient', appointments, reminders, reports, contacts, summary: { appointmentCount: await Appointment.countDocuments({ patient: req.user._id, status: { $in: ['pending','confirmed'] }, date: { $gte: now } }), activeReminderCount: await Reminder.countDocuments({ patient: req.user._id, active: true }), reportCount: await HealthReport.countDocuments({ patient: req.user._id }) } });
  } catch (err) { next(err); }
});

router.get('/clinics', async (req, res, next) => { try { const { limit, page } = pageParams(req); const q = {}; if (req.query.q) q.$or = ['name','specialty','address'].map(k => ({ [k]: { $regex: escapeRegex(String(req.query.q).slice(0,80)), $options: 'i' } })); if (req.query.specialty) q.specialty = { $regex: escapeRegex(String(req.query.specialty).slice(0,80)), $options: 'i' }; q.active = true; const [items,total] = await Promise.all([Clinic.find(q).sort({ verified: -1, name: 1 }).skip((page-1)*limit).limit(limit),Clinic.countDocuments(q)]); res.json({ items: items.map(asPublicClinic), page, limit, total }); } catch (e) { next(e); } });
router.get('/clinics/saved',allowRoles('patient'),async(req,res,next)=>{try{const account=await User.findById(req.user._id).populate({path:'savedClinics',match:{active:true}}).select('savedClinics');res.json({items:(account?.savedClinics||[]).map(asPublicClinic)});}catch(e){next(e);}});
router.put('/clinics/saved/:clinicId',allowRoles('patient'),async(req,res,next)=>{try{const clinic=await Clinic.findOne({_id:req.params.clinicId,active:true});if(!clinic)return res.status(404).json({error:'Clinic not found.'});await User.updateOne({_id:req.user._id},{$addToSet:{savedClinics:clinic._id}});await audit(req.user._id,'clinic.save','Clinic',clinic._id);res.json({clinic:asPublicClinic(clinic)});}catch(e){next(e);}});
router.delete('/clinics/saved/:clinicId',allowRoles('patient'),async(req,res,next)=>{try{const result=await User.updateOne({_id:req.user._id},{$pull:{savedClinics:req.params.clinicId}});if(!result.matchedCount)return res.status(404).json({error:'Account not found.'});await audit(req.user._id,'clinic.unsave','Clinic',req.params.clinicId);res.json({ok:true});}catch(e){next(e);}});
router.get('/clinics/mine', allowRoles('clinic'), async (req,res,next) => { try { const clinic = await Clinic.findOne({ owner: req.user._id }); if (!clinic) return res.status(404).json({ error: 'Clinic profile not found.' }); res.json({ clinic: asPublicClinic(clinic) }); } catch(e) { next(e); } });
router.patch('/clinics/mine', allowRoles('clinic'), async (req,res,next) => { try { const schema = z.object({ name: z.string().trim().min(2).max(120).optional(), specialty: z.string().trim().min(2).max(80).optional(), address: z.string().trim().min(5).max(240).optional(), phone: z.string().trim().max(30).optional(), openingHours: z.string().trim().max(500).optional(), slotMinutes: z.number().int().min(10).max(120).optional(), lat: z.number().min(-90).max(90).optional(), lon: z.number().min(-180).max(180).optional() }).strict(); const body=schema.parse(req.body); const update={ ...body }; if (body.lat !== undefined && body.lon !== undefined) update.location={ type:'Point', coordinates:[body.lon,body.lat] }; delete update.lat; delete update.lon; if(update.address==='Add your clinic address')return res.status(400).json({error:'Add your clinic address before publishing the listing.'}); const clinic=await Clinic.findOneAndUpdate({owner:req.user._id},{$set:{...update,active:true}},{new:true,runValidators:true}); if(!clinic) return res.status(404).json({error:'Clinic profile not found.'}); res.json({clinic:asPublicClinic(clinic)}); } catch(e){next(e);} });

router.put('/clinics/mine/availability', allowRoles('clinic'), async (req,res,next)=>{
  try {
    const input=z.object({windows:z.array(z.object({weekday:z.number().int().min(0).max(6),startMinutes:z.number().int().min(0).max(1439),endMinutes:z.number().int().min(1).max(1440)}).refine(w=>w.endMinutes>w.startMinutes)).max(50)}).strict().parse(req.body);
    const clinic=await Clinic.findOne({owner:req.user._id});
    if(!clinic) return res.status(404).json({error:'Clinic profile not found.'});
    await Availability.deleteMany({clinic:clinic._id});
    if(input.windows.length){
      await Availability.insertMany(input.windows.map(w=>({...w,clinic:clinic._id,active:true})));
    }
    res.json({availability:input.windows});
  }catch(e){next(e);}
});

router.get('/clinics/:clinicId/slots', allowRoles('patient'), async (req,res,next)=>{
  try {
    const input=z.object({date:z.string().regex(/^\d{4}-\d{2}-\d{2}$/)}).parse(req.query);
    const clinic=await Clinic.findOne({_id:req.params.clinicId,active:true});
    if(!clinic)return res.status(404).json({error:'Clinic not found.'});
    const day=new Date(`${input.date}T00:00:00.000Z`);
    if(Number.isNaN(day.getTime()))return res.status(400).json({error:'Choose a valid date.'});
    const nextDay=new Date(day); nextDay.setUTCDate(nextDay.getUTCDate()+1);
    const windows=await Availability.find({clinic:clinic._id,weekday:day.getUTCDay(),active:true});
    const fallback=windows.length?windows:[{startMinutes:9*60,endMinutes:17*60}];
    const booked=await Appointment.find({clinic:clinic._id,activeSlot:true,date:{$gte:day,$lt:nextDay}}).select('date slotKey');
    const bookedKeys=new Set(booked.map(a=>a.slotKey));
    const slots=[];
    for(const window of fallback){
      for(let minutes=window.startMinutes;minutes+clinic.slotMinutes<=window.endMinutes;minutes+=clinic.slotMinutes){
        const date=new Date(day);
        date.setUTCMinutes(minutes);
        const slotKey=Math.floor(date.getTime()/(clinic.slotMinutes*60*1000));
        if(date>new Date()&&!bookedKeys.has(slotKey))slots.push({date:date.toISOString(),slotKey});
      }
    }
    res.json({slots,timezone:'UTC',clinicId:clinic.id});
  }catch(e){next(e);}
});

router.get('/appointments', async (req,res,next) => { try { const { limit,page }=pageParams(req); const q=req.user.role==='clinic'?{clinic:(await Clinic.findOne({owner:req.user._id}))?._id}:{patient:req.user._id}; if(req.query.status) q.status=String(req.query.status); const [items,total]=await Promise.all([Appointment.find(q).sort({date:-1}).skip((page-1)*limit).limit(limit).populate(req.user.role==='clinic'?'patient':'clinic',req.user.role==='clinic'?'name':'name specialty address verified'),Appointment.countDocuments(q)]); res.json({items,page,limit,total}); } catch(e){next(e);} });
router.post('/appointments', allowRoles('patient'), async (req,res,next) => { try { const input=appointmentSchema.parse(req.body); const clinic=await Clinic.findOne({_id:input.clinicId,active:true}); if(!clinic) return res.status(404).json({error:'Clinic not found.'}); const date=new Date(input.date); if(date <= new Date() || date.getTime()>Date.now()+180*86400000) return res.status(400).json({error:'Choose a date in the next six months.'}); const slotMs=clinic.slotMinutes*60*1000; const slotKey=Math.floor(date.getTime()/slotMs); const appointment=await Appointment.create({patient:req.user._id,clinic:clinic._id,date,slotKey,reason:input.reason,status:'pending',activeSlot:true}); await Notification.create({user:clinic.owner,type:'appointment_request',message:`New appointment request for ${date.toLocaleString('en-IN',{timeZone:req.user.timezone})}.`,channel:'in_app',status:'delivered'}); await audit(req.user._id,'appointment.request','Appointment',appointment._id); res.status(201).json({appointment}); } catch(e){ if(e?.code===11000) return res.status(409).json({error:'That time has already been requested or booked. Choose another time.'}); next(e);} });
router.patch('/appointments/:id/status', allowRoles('clinic'), async (req,res,next) => { try { const schema=z.object({status:z.enum(['confirmed','rejected','cancelled','completed'])}); const {status}=schema.parse(req.body); const clinic=await Clinic.findOne({owner:req.user._id}); if(!clinic)return res.status(404).json({error:'Clinic profile not found.'}); const appointment=await Appointment.findOne({_id:req.params.id,clinic:clinic._id}); if(!appointment)return res.status(404).json({error:'Appointment not found.'}); if(appointment.status==='completed'||appointment.status==='rejected'||appointment.status==='cancelled')return res.status(409).json({error:'This appointment is already closed.'}); if(status==='completed'&&appointment.status!=='confirmed')return res.status(409).json({error:'Only confirmed visits can be completed.'}); appointment.status=status; if(['rejected','cancelled','completed'].includes(status))appointment.activeSlot=false; await appointment.save(); await Notification.create({user:appointment.patient,type:'appointment_update',message:`Your appointment request was ${status}.`,channel:'in_app',status:'delivered'}); await audit(req.user._id,`appointment.${status}`,'Appointment',appointment._id); res.json({appointment}); }catch(e){next(e);} });
router.patch('/appointments/:id/cancel', allowRoles('patient'), async(req,res,next)=>{try{const a=await Appointment.findOne({_id:req.params.id,patient:req.user._id});if(!a)return res.status(404).json({error:'Appointment not found.'});if(!['pending','confirmed'].includes(a.status))return res.status(409).json({error:'This appointment cannot be cancelled.'});a.status='cancelled';a.activeSlot=false;await a.save();res.json({appointment:a});}catch(e){next(e);}});

router.get('/reminders', allowRoles('patient'), async (req,res,next)=>{try{const {limit,page}=pageParams(req);const q={patient:req.user._id};if(req.query.active!==undefined)q.active=req.query.active==='true';const [items,total]=await Promise.all([Reminder.find(q).sort({scheduledAt:1}).skip((page-1)*limit).limit(limit),Reminder.countDocuments(q)]);res.json({items,page,limit,total});}catch(e){next(e);}});
router.post('/reminders', allowRoles('patient'), async(req,res,next)=>{try{const data=reminderSchema.parse(req.body);const r=await Reminder.create({...data,patient:req.user._id,scheduledAt:new Date(data.scheduledAt)});await Notification.create({user:req.user._id,type:'reminder_created',message:`Reminder added: ${r.title}`,channel:'in_app',status:'delivered'});await audit(req.user._id,'reminder.create','Reminder',r._id);res.status(201).json({reminder:r});}catch(e){next(e);}});
router.post('/reminders/:id/complete',allowRoles('patient'),async(req,res,next)=>{try{const r=await Reminder.findOne({_id:req.params.id,patient:req.user._id,active:true});if(!r)return res.status(404).json({error:'Reminder not found.'});r.completions.push({completedAt:new Date()});if(r.recurrence==='once')r.active=false;else {const d=new Date(r.scheduledAt); if(r.recurrence==='daily')d.setDate(d.getDate()+1);else d.setDate(d.getDate()+7);r.scheduledAt=d;}await r.save();await audit(req.user._id,'reminder.complete','Reminder',r._id);res.json({reminder:r});}catch(e){next(e);}});
router.delete('/reminders/:id',allowRoles('patient'),async(req,res,next)=>{try{const r=await Reminder.findOneAndUpdate({_id:req.params.id,patient:req.user._id},{active:false},{new:true});if(!r)return res.status(404).json({error:'Reminder not found.'});res.json({reminder:r});}catch(e){next(e);}});

router.get('/reports',allowRoles('patient'),async(req,res,next)=>{try{const {limit,page}=pageParams(req);const q={patient:req.user._id};if(req.query.category)q.category=String(req.query.category);const [items,total]=await Promise.all([HealthReport.find(q).select('-storageKey').sort({reportDate:-1}).skip((page-1)*limit).limit(limit),HealthReport.countDocuments(q)]);res.json({items,page,limit,total});}catch(e){next(e);}});
router.post('/reports',allowRoles('patient'),(req,res,next)=>upload.single('file')(req,res,err=>err?res.status(400).json({error:err.message}):next()),async(req,res,next)=>{try{if(!req.file)return res.status(400).json({error:'Choose a PDF, PNG, JPEG, or WebP file.'});const file=req.file;const allowed={'application/pdf':['%PDF-'],'image/png':['89504e47'],'image/jpeg':['ffd8ff'],'image/webp':['52494646']};const header=file.buffer.subarray(0,8).toString('hex');const valid=Object.entries(allowed).some(([mime,signatures])=>mime===file.mimetype&&signatures.some(sig=>mime==='application/pdf'?file.buffer.subarray(0,5).toString('ascii')===sig:header.startsWith(sig)));if(!valid)return res.status(400).json({error:'The file content does not match a supported PDF or image format.'});const schema=z.object({title:z.preprocess(v=>v===''?undefined:v,z.string().trim().min(2).max(120).optional()),category:z.preprocess(v=>v===''?undefined:v,z.string().trim().max(50).optional()),reportDate:z.preprocess(v=>v===''?undefined:v,z.string().datetime().optional()),notes:z.preprocess(v=>v===''?undefined:v,z.string().max(1000).optional())});const meta=schema.parse(req.body);await mkdir(privateDir,{recursive:true});const storageKey=randomUUID();await writeFile(path.join(privateDir,storageKey),file.buffer,{flag:'wx'});try{const report=await HealthReport.create({patient:req.user._id,title:meta.title||file.originalname.slice(0,120),category:meta.category||'Other',reportDate:meta.reportDate||new Date(),notes:meta.notes,storageKey,originalName:path.basename(file.originalname).slice(0,180),mimeType:file.mimetype,size:file.size});await audit(req.user._id,'report.upload','HealthReport',report._id);res.status(201).json({report:report.toJSON()});}catch(err){await unlink(path.join(privateDir,storageKey)).catch(()=>{});throw err;}}catch(e){next(e);}});
router.get('/reports/:id/download',allowRoles('patient'),async(req,res,next)=>{try{const report=await HealthReport.findOne({_id:req.params.id,patient:req.user._id}).select('+storageKey');if(!report)return res.status(404).json({error:'Report not found.'});const file=await readFile(path.join(privateDir,report.storageKey));await audit(req.user._id,'report.download','HealthReport',report._id);res.setHeader('Content-Type',report.mimeType);res.setHeader('Content-Disposition',`attachment; filename="${path.basename(report.originalName).replace(/["\r\n]/g,'_')}"`);res.setHeader('Cache-Control','private, no-store');res.send(file);}catch(e){if(e.code==='ENOENT')return res.status(404).json({error:'Stored report file is unavailable.'});next(e);}});
router.patch('/reports/:id',allowRoles('patient'),async(req,res,next)=>{try{const changes=z.object({title:z.string().trim().min(2).max(120).optional(),category:z.string().trim().max(50).optional(),notes:z.string().max(1000).optional(),tags:z.array(z.string().trim().max(30)).max(10).optional()}).strict().parse(req.body);const report=await HealthReport.findOneAndUpdate({_id:req.params.id,patient:req.user._id},{$set:changes},{new:true,runValidators:true}).select('-storageKey');if(!report)return res.status(404).json({error:'Report not found.'});res.json({report});}catch(e){next(e);}});
router.delete('/reports/:id',allowRoles('patient'),async(req,res,next)=>{try{const report=await HealthReport.findOne({_id:req.params.id,patient:req.user._id}).select('+storageKey');if(!report)return res.status(404).json({error:'Report not found.'});await HealthReport.deleteOne({_id:report._id});await unlink(path.join(privateDir,report.storageKey)).catch(()=>{});await audit(req.user._id,'report.delete','HealthReport',report._id);res.json({ok:true});}catch(e){next(e);}});

router.get('/nearby',allowRoles('patient'),async(req,res,next)=>{try{const {lat,lon,radius}=coordsSchema.parse(req.query);const items=await findNearby(lat,lon,radius);res.json({items,source:'OpenStreetMap via Overpass',radiusMeters:radius,notice:'Map coverage and facility details may be incomplete. Confirm details with the provider.'});}catch(e){next(e);}});
router.get('/notifications',async(req,res,next)=>{try{const items=await Notification.find({user:req.user._id}).sort({createdAt:-1}).limit(30);res.json({items});}catch(e){next(e);}});
router.post('/notifications/:id/read',async(req,res,next)=>{try{const notification=await Notification.findOneAndUpdate({_id:req.params.id,user:req.user._id,readAt:{$exists:false}},{$set:{readAt:new Date()}},{new:true});if(!notification)return res.status(404).json({error:'Notification not found.'});res.json({notification});}catch(e){next(e);}});
router.get('/care/summary',allowRoles('patient'),async(req,res,next)=>{try{const [appointments,reminders,reports,tasks]=await Promise.all([Appointment.find({patient:req.user._id,status:{$in:['pending','confirmed']},date:{$gte:new Date()}}).populate('clinic','name specialty').limit(5),Reminder.find({patient:req.user._id,active:true}).sort({scheduledAt:1}).limit(10),HealthReport.countDocuments({patient:req.user._id}),CareTask.find({patient:req.user._id,completedAt:null}).sort({dueAt:1}).limit(10)]);res.json({appointments,reminders,reportsCount:reports,tasks});}catch(e){next(e);}});
router.post('/care/tasks',allowRoles('patient'),async(req,res,next)=>{try{const data=z.object({title:z.string().trim().min(2).max(160),dueAt:z.string().datetime().optional(),source:z.enum(['user','agent']).default('user')}).parse(req.body);const task=await CareTask.create({patient:req.user._id,title:data.title,dueAt:data.dueAt?new Date(data.dueAt):undefined,source:data.source,authorizedAt:new Date()});res.status(201).json({task});}catch(e){next(e);}});
router.post('/agent/execute',allowRoles('patient'),async(req,res,next)=>{try{const input=z.object({tool:z.enum(['createReminder','markReminderCompleted','requestAppointment','createCareTask']),args:z.record(z.unknown()),confirmed:z.literal(true)}).strict().parse(req.body);const result=await executeConfirmedTool(input.tool,input.args,req.user);await audit(req.user._id,`agent.${input.tool}`,'CareAction',result._id);res.status(201).json({result,notice:'Saved with your confirmation.'});}catch(e){if(e?.code===11000)return res.status(409).json({error:'That time has already been requested or booked. Choose another time.'});next(e);}});
export default router;
