import { Router } from 'express';
import { z } from 'zod';
import { Conversation, DirectConversation, Clinic } from '../models/index.js';
import { runCareAgent } from '../agents/orchestrator.js';
import { requireAuth } from '../middleware/auth.js';
import { AIProviderError, getAIStatus } from '../agents/provider.js';

const router = Router();
router.use(requireAuth);
router.get('/status',(req,res)=>res.json(getAIStatus()));
router.post('/', async (req,res,next)=>{try{const {message}=z.object({message:z.string().trim().min(1).max(2000)}).parse(req.body);let conversation=await Conversation.findOne({user:req.user._id}).sort({updatedAt:-1});if(!conversation)conversation=await Conversation.create({user:req.user._id,messages:[]});const history=conversation.messages.slice(-8).map(m=>({role:m.role,content:m.content}));const result=await runCareAgent(message,req.user,history);conversation.messages.push({role:'user',content:message},{role:'assistant',content:result.text});await conversation.save();res.json({reply:result.text,mode:result.mode,provider:result.provider||null,pendingAction:result.pendingAction,disclaimer:'General information only; not a diagnosis or substitute for a clinician.'});}catch(e){if(e instanceof AIProviderError)return res.status(502).json({error:e.message});next(e);}});
router.get('/history',async(req,res,next)=>{try{const c=await Conversation.findOne({user:req.user._id}).sort({updatedAt:-1});res.json({messages:c?.messages||[]});}catch(e){next(e);}});
router.get('/conversations', async (req,res,next) => {
  try {
    let query = { participants: req.user._id };
    if (req.user.role === 'clinic') {
      const clinic = await Clinic.findOne({ owner: req.user._id });
      if (!clinic) return res.json({ items: [] });
      query = { clinic: clinic._id };
    }
    const items = await DirectConversation.find(query).sort({ updatedAt: -1 }).populate('participants','name role').populate('clinic','name');
    res.json({items});
  } catch(e){next(e);}
});
router.post('/conversations/:clinicId/messages', async (req,res,next) => {
  try {
    if (req.user.role !== 'patient') return res.status(403).json({error:'Only patients can start a clinic conversation.'});
    const clinic = await Clinic.findOne({_id:req.params.clinicId,active:true});
    if (!clinic) return res.status(404).json({error:'Clinic not found.'});
    const {body}=z.object({body:z.string().trim().min(1).max(2000)}).strict().parse(req.body);
    let conversation=await DirectConversation.findOne({clinic:clinic._id,participants:req.user._id});
    if (!conversation) conversation=await DirectConversation.create({clinic:clinic._id,participants:[req.user._id,clinic.owner]});
    conversation.messages.push({sender:req.user._id,body});
    await conversation.save();
    res.status(201).json({conversation});
  } catch(e){next(e);}
});
router.post('/conversations/:id/reply', async (req,res,next) => {
  try {
    const conversation=await DirectConversation.findOne({_id:req.params.id,participants:req.user._id});
    if (!conversation) return res.status(404).json({error:'Conversation not found.'});
    const {body}=z.object({body:z.string().trim().min(1).max(2000)}).strict().parse(req.body);
    conversation.messages.push({sender:req.user._id,body});
    await conversation.save();
    res.status(201).json({conversation});
  } catch(e){next(e);}
});
router.post('/conversations/:id/read', async (req,res,next) => {
  try {
    const conversation=await DirectConversation.findOne({_id:req.params.id,participants:req.user._id});
    if (!conversation) return res.status(404).json({error:'Conversation not found.'});
    let changed=false;
    for(const message of conversation.messages){
      if(!message.readAt && String(message.sender)!==String(req.user._id)){
        message.readAt=new Date();
        changed=true;
      }
    }
    if(changed)await conversation.save();
    res.json({ok:true});
  } catch(e){next(e);}
});
export default router;
