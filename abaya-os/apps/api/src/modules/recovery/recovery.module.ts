import { Module } from '@nestjs/common';
import { RecoveryController, TrackingController } from './recovery.controller';
import { RecoveryService } from './recovery.service';

@Module({ controllers: [TrackingController, RecoveryController], providers: [RecoveryService] })
export class RecoveryModule {}
