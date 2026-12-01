import { Module } from '@nestjs/common';

import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from '../prisma/prisma.module.js';
import { StorageModule } from '../storage/storage.module.js';
import { AuthModule } from '../auth/auth.module.js';

import { AiFeedbackController } from './ai-feedback.controller.js';
import { AiFeedbackService } from './ai-feedback.service.js';

@Module({
  imports: [ConfigModule, PrismaModule, StorageModule, AuthModule],
  controllers: [AiFeedbackController],
  providers: [AiFeedbackService],
  exports: [AiFeedbackService],
})
export class AiFeedbackModule {}