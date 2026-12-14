import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { unlink } from 'node:fs/promises';
import path from 'node:path';
import { User, Clinic, Appointment, Reminder, HealthReport, Notification, AuditLog, Conversation, CareTask } from '../src/models/index.js';

const base=process.env.SMOKE_API_URL||'http://localhost:4000/api';
const createdUsers=[];
const smokeEmails=[];
async function request(route,{method='GET',body,form,cookie}={}){
  const headers={};if(cookie)headers.Cookie=cookie;if(body)headers['Content-Type']='application/json';
  const response=await fetch(`${base}${route}`,{method,headers,body:form|| (body?JSON.stringify(body):undefined)});
  const data=await response.json().catch(()=>({}));return {response,data,cookie:response.headers.get('set-cookie')?.split(';')[0]};
}
async function register(role){const email=`smoke-${role}-${Date.now()}-${Math.random().toString(16).slice(2)}@example.test`;smokeEmails.push(email);const r=await request('/auth/register',{method:'POST',body:{name:`Smoke ${role}`,email,password:'test-password-12345',role}});if(r.data.user)createdUsers.push(r.data.user.id);assert.equal(r.response.status,201,JSON.stringify(r.data));return r;}
try{
  const health=await request('/health');assert.equal(health.data.database,'connected');
  const patient=await register('patient');const patientCookie=patient.cookie;
  const login=await request('/auth/login',{method:'POST',body:{email:patient.data.user.email,password:'test-password-12345'}});assert.equal(login.response.status,200);assert.ok(login.cookie);
  let d=await request('/dashboard',{cookie:patientCookie});assert.equal(d.response.status,200);assert.equal(d.data.role,'patient');
  d=await request('/reminders',{method:'POST',cookie:patientCookie,body:{title:'Smoke test reminder',type:'routine',scheduledAt:new Date(Date.now()+86400000).toISOString(),recurrence:'once'}});assert.equal(d.response.status,201);const reminderId=d.data.reminder._id;
  d=await request(`/reminders/${reminderId}/complete`,{method:'POST',cookie:patientCookie});assert.equal(d.response.status,200);assert.equal(d.data.reminder.active,false);
  const unconfirmed=await request('/agent/execute',{method:'POST',cookie:patientCookie,body:{tool:'createCareTask',args:{title:'Should not be saved'},confirmed:false}});assert.equal(unconfirmed.response.status,400,'Agent writes require explicit confirmation.');
  d=await request('/agent/execute',{method:'POST',cookie:patientCookie,body:{tool:'createCareTask',args:{title:'Confirmed smoke task'},confirmed:true}});assert.equal(d.response.status,201);
  const form=new FormData();form.append('title','Smoke test report');form.append('category','Lab result');form.append('file',new Blob(['%PDF-1.4\nsmoke'],{type:'application/pdf'}),'smoke.pdf');
  d=await request('/reports',{method:'POST',cookie:patientCookie,form});assert.equal(d.response.status,201,JSON.stringify(d.data));const reportId=d.data.report._id;
  d=await request(`/reports/${reportId}/download`,{cookie:patientCookie});assert.equal(d.response.status,200,'The owner should be able to download the report.');
  const patientTwo=await register('patient');d=await request(`/reports/${reportId}/download`,{cookie:patientTwo.cookie});assert.equal(d.response.status,404,'A different patient must not download this report.');
  d=await request('/chat',{method:'POST',cookie:patientCookie,body:{message:'Help me organize my care'}});assert.equal(d.response.status,200);assert.ok(d.data.reply);assert.ok(['safe_fallback','configured_ai'].includes(d.data.mode));
  const clinicUser=await register('clinic');const clinicCookie=clinicUser.cookie;
  d=await request('/clinics/mine',{method:'PATCH',cookie:clinicCookie,body:{name:'Smoke Test Clinic',specialty:'General practice',address:'1 Demo Road, Bengaluru',openingHours:'9am–5pm',phone:'+910000000000',slotMinutes:30}});assert.equal(d.response.status,200);assert.equal(d.data.clinic.verified,false);const clinicId=d.data.clinic.id;
  d=await request(`/clinics/saved/${clinicId}`,{method:'PUT',cookie:patientCookie});assert.equal(d.response.status,200);d=await request('/clinics/saved',{cookie:patientCookie});assert.ok(d.data.items.some(c=>c.id===clinicId));d=await request(`/clinics/saved/${clinicId}`,{method:'DELETE',cookie:patientCookie});assert.equal(d.response.status,200);
  d=await request('/appointments',{method:'POST',cookie:patientCookie,body:{clinicId,date:new Date(Date.now()+3*86400000).toISOString(),reason:'Smoke test appointment request'}});assert.equal(d.response.status,201);const appointmentId=d.data.appointment._id;assert.equal(d.data.appointment.status,'pending');
  d=await request('/appointments',{method:'POST',cookie:patientTwo.cookie,body:{clinicId,date:new Date(Date.now()+3*86400000).toISOString(),reason:'Conflict smoke test'}});assert.equal(d.response.status,409,'A duplicate active clinic slot must be rejected.');
  d=await request('/appointments',{cookie:clinicCookie});assert.equal(d.response.status,200);assert.ok(d.data.items.some(a=>a._id===appointmentId));
  d=await request(`/appointments/${appointmentId}/status`,{method:'PATCH',cookie:clinicCookie,body:{status:'confirmed'}});assert.equal(d.response.status,200);assert.equal(d.data.appointment.status,'confirmed');
  d=await request('/appointments',{cookie:patientCookie});assert.equal(d.response.status,200);assert.ok(d.data.items.some(a=>a.status==='confirmed'));
  console.log('Smoke passed: health, registration, dashboard, reminder completion, private report upload and ownership, chat fallback, clinic setup, pending booking, slot conflict, clinic confirmation.');
}finally{
  if(process.env.MONGODB_URI&&(createdUsers.length||smokeEmails.length)){
    await mongoose.connect(process.env.MONGODB_URI);
    const byId=createdUsers.map(x=>new mongoose.Types.ObjectId(x));
    const byEmail=await User.find({$or:[{_id:{$in:byId}},{email:{$in:smokeEmails}},{email:/^smoke-clinic-.*@example\.test$/}]}).select('_id');
    const ids=byEmail.map(x=>x._id);
    const reports=await HealthReport.find({patient:{$in:ids}}).select('+storageKey');
    const uploadRoot=path.resolve(process.env.UPLOAD_DIR||'./private-uploads');
    for(const r of reports)await unlink(path.join(uploadRoot,r.storageKey)).catch(()=>{});
    const clinics=await Clinic.find({owner:{$in:ids}}).select('_id');const clinicIds=clinics.map(c=>c._id);
    await Promise.all([Appointment.deleteMany({$or:[{patient:{$in:ids}},{clinic:{$in:clinicIds}}]}),Reminder.deleteMany({patient:{$in:ids}}),HealthReport.deleteMany({patient:{$in:ids}}),CareTask.deleteMany({patient:{$in:ids}}),Conversation.deleteMany({user:{$in:ids}}),Notification.deleteMany({user:{$in:ids}}),AuditLog.deleteMany({actor:{$in:ids}}),Clinic.deleteMany({owner:{$in:ids}}),User.deleteMany({_id:{$in:ids}})]);
    await mongoose.disconnect();
  }
}
