import { Module } from '@nestjs/common';
import { AnalyticsService } from './analytics.service';
import { AnalyticsController } from './analytics.controller';
import { ExitController } from './exit.controller';
import { LeadController } from './lead.controller';
import { AntifraudModule } from '../antifraud/antifraud.module';

@Module({ imports: [AntifraudModule], providers: [AnalyticsService], controllers: [AnalyticsController, ExitController, LeadController], exports: [AnalyticsService] })
export class AnalyticsModule {}
