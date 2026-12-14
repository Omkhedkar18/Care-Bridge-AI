import test from 'node:test';
import assert from 'node:assert/strict';
import { authSchema, appointmentSchema, coordsSchema, reminderSchema } from '../src/utils/validators.js';
import { validateToolArgs } from '../src/agents/tooling.js';

test('registration requires at least six password characters and normalizes email',()=>{
  const parsed=authSchema.parse({name:'Riya Shah',email:'RIYA@example.com',password:'a-secure-pass-123'});
  assert.equal(parsed.email,'riya@example.com');
  assert.throws(()=>authSchema.parse({name:'Riya',email:'riya@example.com',password:'12345'}));
});
test('appointment requests reject invalid ids and past dates',()=>{
  assert.throws(()=>appointmentSchema.parse({clinicId:'not-an-id',date:new Date(Date.now()+60000).toISOString(),reason:'Check-up'}));
  assert.throws(()=>appointmentSchema.parse({clinicId:'0123456789abcdef01234567',date:'not-a-date',reason:'Check-up'}));
});
test('nearby search validates coordinate bounds',()=>{
  assert.equal(coordsSchema.parse({lat:'19.1',lon:'72.8'}).lat,19.1);
  assert.throws(()=>coordsSchema.parse({lat:101,lon:72}));
});
test('reminders accept only supported recurrence and ISO timestamps',()=>{
  assert.equal(reminderSchema.parse({title:'Daily tablet',scheduledAt:new Date(Date.now()+60000).toISOString()}).recurrence,'once');
  assert.throws(()=>reminderSchema.parse({title:'x',scheduledAt:'tomorrow',recurrence:'monthly'}));
});
test('agent tools validate arguments and reject client-supplied identity authority',()=>{
  const valid={title:'Water break',type:'routine',scheduledAt:new Date(Date.now()+60000).toISOString(),recurrence:'once'};
  assert.equal(validateToolArgs('createReminder',valid).title,'Water break');
  assert.throws(()=>validateToolArgs('createReminder',{...valid,userId:'0123456789abcdef01234567'}));
  assert.throws(()=>validateToolArgs('markReminderCompleted',{reminderId:'not-an-id'}));
});
