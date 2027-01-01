import { Module } from '@nestjs/common';
import { AiLedger } from './application/ai-ledger.js';

// AI module (section 7.1, M10): the owners' switches and what AI costs. The modules that use AI
// hold their own requests and what comes back.
@Module({ providers: [AiLedger], exports: [AiLedger] })
export class AiModule {}
