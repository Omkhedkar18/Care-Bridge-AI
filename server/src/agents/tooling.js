import { z } from 'zod';
import { Appointment, CareTask, Clinic, HealthReport, Notification, Reminder } from '../models/index.js';
import { findNearby } from '../services/nearby.js';
import { coordsSchema } from '../utils/validators.js';

const id=z.string().regex(/^[0-9a-f]{24}$/i);
const schemas={
  getUpcomingAppointments:z.object({}).strict(),
  listReminders:z.object({activeOnly:z.boolean().default(true)}).strict(),
  createReminder:z.object({title:z.string().trim().min(2).max(120),type:z.enum(['medication','appointment','routine','care']),scheduledAt:z.string().datetime(),recurrence:z.enum(['once','daily','weekly']),timezone:z.string().max(80).default('Asia/Kolkata')}).strict(),
  markReminderCompleted:z.object({reminderId:id}),
  searchClinics:z.object({query:z.string().trim().max(80).default('')}).strict(),
  requestAppointment:z.object({clinicId:id,date:z.string().datetime(),reason:z.string().trim().min(5).max(1000)}).strict(),
  searchNearbyHospitals:z.object({lat:z.number().min(-90).max(90),lon:z.number().min(-180).max(180),radius:z.number().int().min(1000).max(25000).default(8000)}).strict(),
  listHealthReports:z.object({category:z.string().trim().max(50).optional()}).strict(),
  createCareTask:z.object({title:z.string().trim().min(2).max(160),dueAt:z.string().datetime().optional()}).strict(),
  getUserCareSummary:z.object({}).strict()
};
export const writableTools=new Set(['createReminder','markReminderCompleted','requestAppointment','createCareTask']);
export const toolDefinitions=[
  ['getUpcomingAppointments','List the authenticated user’s next pending or confirmed appointments.'],
  ['listReminders','List the authenticated user’s active reminders, or all reminders when activeOnly is false.'],
  ['createReminder','Propose a new reminder. This action requires user confirmation.'],
  ['markReminderCompleted','Propose marking one of the authenticated user’s reminders complete. Requires confirmation.'],
  ['searchClinics','Search registered clinics by name, specialty, or address.'],
  ['requestAppointment','Propose an appointment request at a registered clinic. Requires confirmation; stays pending until clinic confirms.'],
  ['searchNearbyHospitals','Search OpenStreetMap near coordinates explicitly supplied by the user.'],
  ['listHealthReports','List report metadata owned by the authenticated user. Never returns file contents.'],
  ['createCareTask','Propose a care task. Requires confirmation.'],
  ['getUserCareSummary','Summarize the authenticated user’s upcoming appointments, active reminders, and open care tasks.']
].map(([name,description])=>({type:'function',function:{name,description,parameters:{type:'object',properties:toolProperties(name),required:toolRequired(name),additionalProperties:false}}}));

function toolProperties(name){
  const p={getUpcomingAppointments:{},listReminders:{activeOnly:{type:'boolean'}},createReminder:{title:{type:'string'},type:{type:'string',enum:['medication','appointment','routine','care']},scheduledAt:{type:'string',format:'date-time'},recurrence:{type:'string',enum:['once','daily','weekly']},timezone:{type:'string'}},markReminderCompleted:{reminderId:{type:'string'}},searchClinics:{query:{type:'string'}},requestAppointment:{clinicId:{type:'string'},date:{type:'string',format:'date-time'},reason:{type:'string'}},searchNearbyHospitals:{lat:{type:'number'},lon:{type:'number'},radius:{type:'integer',minimum:1000,maximum:25000}},listHealthReports:{category:{type:'string'}},createCareTask:{title:{type:'string'},dueAt:{type:'string',format:'date-time'}},getUserCareSummary:{}};
  return p[name];
}
function toolRequired(name){return {getUpcomingAppointments:[],listReminders:[],createReminder:['title','type','scheduledAt','recurrence'],markReminderCompleted:['reminderId'],searchClinics:[],requestAppointment:['clinicId','date','reason'],searchNearbyHospitals:['lat','lon'],listHealthReports:[],createCareTask:['title'],getUserCareSummary:[]}[name];}

export function validateToolArgs(tool,args){const schema=schemas[tool];if(!schema)throw new Error('That assistant action is not supported.');return schema.parse(args);}
export async function executeReadTool(tool,args,user){
  const input=validateToolArgs(tool,args);const uid=user._id;
  if(tool==='getUpcomingAppointments')return Appointment.find({patient:uid,status:{$in:['pending','confirmed']},date:{$gte:new Date()}}).sort({date:1}).limit(10).populate('clinic','name specialty verified').lean();
  if(tool==='listReminders')return Reminder.find({patient:uid,...(input.activeOnly?{active:true}:{})}).sort({scheduledAt:1}).limit(30).lean();
  if(tool==='searchClinics'){const q={active:true};if(input.query)q.$or=['name','specialty','address'].map(k=>({[k]:{$regex:input.query.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),$options:'i'}}));return (await Clinic.find(q).sort({verified:-1,name:1}).limit(12)).map(c=>({id:c.id,name:c.name,specialty:c.specialty,address:c.address,verified:c.verified,verificationStatus:c.verificationStatus}));}
  if(tool==='searchNearbyHospitals')return findNearby(input.lat,input.lon,input.radius);
  if(tool==='listHealthReports'){const q={patient:uid};if(input.category)q.category=input.category;return HealthReport.find(q).select('-storageKey -originalName -size').sort({reportDate:-1}).limit(30).lean();}
  if(tool==='getUserCareSummary'){const [appointments,reminders,tasks,reports]=await Promise.all([Appointment.find({patient:uid,status:{$in:['pending','confirmed']},date:{$gte:new Date()}}).sort({date:1}).limit(5).populate('clinic','name specialty').lean(),Reminder.find({patient:uid,active:true}).sort({scheduledAt:1}).limit(10).lean(),CareTask.find({patient:uid,completedAt:null}).sort({dueAt:1}).limit(10).lean(),HealthReport.countDocuments({patient:uid})]);return {appointments,reminders,tasks,reportCount:reports};}
  throw new Error('That tool is not a read-only action.');
}
export async function executeConfirmedTool(tool,args,user){
  if(!writableTools.has(tool))throw new Error('That assistant action is not supported.');
  const input=validateToolArgs(tool,args);let result;
  if(tool==='createReminder')result=await Reminder.create({patient:user._id,...input,scheduledAt:new Date(input.scheduledAt),timezone:input.timezone||user.timezone});
  if(tool==='markReminderCompleted'){const r=await Reminder.findOne({_id:input.reminderId,patient:user._id,active:true});if(!r)throw new Error('Reminder not found.');r.completions.push({completedAt:new Date()});if(r.recurrence==='once')r.active=false;else{const d=new Date(r.scheduledAt);d.setDate(d.getDate()+(r.recurrence==='daily'?1:7));r.scheduledAt=d;}result=await r.save();}
  if(tool==='requestAppointment'){const clinic=await Clinic.findOne({_id:input.clinicId,active:true});if(!clinic)throw new Error('Clinic not found.');const date=new Date(input.date);if(date<=new Date()||date.getTime()>Date.now()+180*86400000)throw new Error('Choose a date in the next six months.');const slotKey=Math.floor(date.getTime()/(clinic.slotMinutes*60000));result=await Appointment.create({patient:user._id,clinic:clinic._id,date,slotKey,reason:input.reason,status:'pending',activeSlot:true});await Notification.create({user:clinic.owner,type:'appointment_request',message:'A patient has sent an appointment request.',channel:'in_app',status:'delivered'});}
  if(tool==='createCareTask')result=await CareTask.create({patient:user._id,title:input.title,dueAt:input.dueAt?new Date(input.dueAt):undefined,source:'agent',authorizedAt:new Date()});
  return result;
}
