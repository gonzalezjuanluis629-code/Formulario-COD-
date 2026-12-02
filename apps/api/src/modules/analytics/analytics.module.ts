import { Module } from '@nestjs/common';
import { AnalyticsService } from './analytics.service';
import { AnalyticsController } from './analytics.controller';
import { ExitController } from './exit.controller';

@Module({ providers: [AnalyticsService], controllers: [AnalyticsController, ExitController], exports: [AnalyticsService] })
export class AnalyticsModule {}
