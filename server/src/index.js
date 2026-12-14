import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { rateLimit } from 'express-rate-limit';
import mongoose from 'mongoose';
import { createServer } from 'node:http';
import { Server as SocketServer } from 'socket.io';
import jwt from 'jsonwebtoken';
import authRoutes from './routes/auth.js';
import apiRoutes from './routes/api.js';
import chatRoutes from './routes/chat.js';
import { connectDatabase } from './config/db.js';
import { User, DirectConversation } from './models/index.js';

const app=express();
app.disable('x-powered-by');
app.use(helmet({crossOriginResourcePolicy:{policy:'same-site'}}));
const allowedOrigins=(process.env.CLIENT_ORIGIN||'http://localhost:5173').split(',').map(v=>v.trim()).filter(Boolean);
app.use(cors({origin:(origin,callback)=>!origin||allowedOrigins.includes(origin)?callback(null,true):callback(new Error('Origin is not allowed.')),credentials:true}));
app.use(express.json({limit:'1mb'}));app.use(cookieParser());
app.use((req,res,next)=>{
  if(!['POST','PUT','PATCH','DELETE'].includes(req.method))return next();
  const supplied=req.get('origin')||req.get('referer');
  if(!supplied)return next();
  try {
    const origin=new URL(supplied).origin;
    if(!allowedOrigins.includes(origin))return res.status(403).json({error:'Request origin is not allowed.'});
  } catch { return res.status(403).json({error:'Request origin is invalid.'}); }
  next();
});
app.use('/api/auth',rateLimit({windowMs:15*60*1000,limit:30,standardHeaders:true,legacyHeaders:false}));
app.use('/api',rateLimit({windowMs:60*1000,limit:120,standardHeaders:true,legacyHeaders:false}));
app.get('/api/health',(req,res)=>res.json({ok:true,database:mongoose.connection.readyState===1?'connected':'disconnected',service:'carebridge-api'}));
app.use('/api/auth',authRoutes);app.use('/api',apiRoutes);app.use('/api/chat',chatRoutes);
app.use((req,res)=>res.status(404).json({error:'The requested endpoint was not found.'}));
app.use((err,req,res,next)=>{if(res.headersSent)return next(err);if(err?.name==='ZodError')return res.status(400).json({error:'Please check the information you entered.',details:err.issues.map(i=>({field:i.path.join('.'),message:i.message}))});if(err?.name==='ValidationError')return res.status(400).json({error:'Some information is invalid.'});if(err?.name==='CastError')return res.status(400).json({error:'Invalid resource identifier.'});console.error('Request failed:',err?.message||'unknown error');res.status(500).json({error:'Something went wrong. Please try again.'});});

const port=Number(process.env.PORT)||4000;
if(process.env.NODE_ENV!=='test'){
  if(!process.env.JWT_SECRET||process.env.JWT_SECRET.length<32){
    console.error('JWT_SECRET must be configured with at least 32 characters.');
    process.exitCode=1;
  } else {
    connectDatabase().then(()=>{
      const server=createServer(app);
      const io=new SocketServer(server,{cors:{origin:allowedOrigins,credentials:true}});
      io.use(async(socket,next)=>{
        try {
          const cookie=socket.handshake.headers.cookie||'';
          const token=cookie.split(';').map(v=>v.trim()).find(v=>v.startsWith('cb_session='))?.split('=')[1];
          if(!token)return next(new Error('Authentication required'));
          const payload=jwt.verify(token,process.env.JWT_SECRET);
          const user=await User.findById(payload.sub).select('_id status');
          if(!user||user.status!=='active')return next(new Error('Authentication required'));
          socket.userId=String(user._id);
          next();
        } catch { next(new Error('Authentication required')); }
      });
      io.on('connection',socket=>{
        socket.on('conversation:join',async(conversationId)=>{
          if(typeof conversationId!=='string'||conversationId.length>100)return;
          const conversation=await DirectConversation.findOne({_id:conversationId,participants:socket.userId});
          if(conversation)socket.join(`conversation:${conversationId}`);
        });
        socket.on('conversation:typing',async(conversationId,typing)=>{
          if(typeof conversationId!=='string')return;
          const conversation=await DirectConversation.findOne({_id:conversationId,participants:socket.userId});
          if(conversation)socket.to(`conversation:${conversationId}`).emit('conversation:typing',{conversationId,typing:Boolean(typing)});
        });
        socket.on('conversation:message',async(payload)=>{
          if(!payload||typeof payload.conversationId!=='string'||typeof payload.body!=='string')return;
          const body=payload.body.trim().slice(0,2000);
          if(!body)return;
          const conversation=await DirectConversation.findOne({_id:payload.conversationId,participants:socket.userId});
          if(!conversation)return;
          conversation.messages.push({sender:socket.userId,body});
          await conversation.save();
          const message=conversation.messages.at(-1);
          io.to(`conversation:${payload.conversationId}`).emit('conversation:message',{conversationId:payload.conversationId,message});
        });
      });
      server.listen(port,()=>console.log(`CareBridge API listening on http://localhost:${port}`));
    }).catch(err=>{console.error(`Database connection failed: ${err.message}`);if(process.env.ALLOW_OFFLINE==='true'){const server=createServer(app);server.listen(port,()=>console.log(`CareBridge API listening without database on http://localhost:${port}`));}else process.exitCode=1;});
  }
}
export default app;
